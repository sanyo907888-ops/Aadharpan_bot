
const { Telegraf, Markup } = require('telegraf');
const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');

// ================= SETTINGS =================

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_ID || '8792043395');

const UPI_ID = '9395257818@okbizaxis';
const UPI_NAME = 'Sany Khan';
const SUPPORT_ID = '@zenwineeyy';

const SEARCH_COST = 1;

const PACKAGES = {
  500: 4,
  1000: 10,
  2000: 20
};

const KYC_API_URL = process.env.KYC_API_URL || '';
const KYC_API_KEY = process.env.KYC_API_KEY || '';

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN missing!');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// ================= DATABASE =================

const DB_FILE = './db.json';

let db = fs.existsSync(DB_FILE)
  ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
  : { users: {}, payments: {} };

if (!db.users) db.users = {};
if (!db.payments) db.payments = {};

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function getUser(id) {
  if (!db.users[id]) {
    db.users[id] = {
      balance: 1,
      freeCreditGiven: true,
      step: null,
      pendingAmount: 0
    };
    saveDB();
  }

  return db.users[id];
}

// ================= MAIN MENU =================

const mainMenu = Markup.keyboard([
  ['Search (1 Credit)', 'My Credits'],
  ['Deposit', 'QR to Bank Details'],
  ['Help & Support']
]).resize();

// ================= START =================

bot.start((ctx) => {
  const user = getUser(ctx.from.id);

  user.step = null;
  saveDB();

  ctx.reply(
    `WELCOME!\n\n` +
    `Welcome Bonus: 1 Credit\n` +
    `Search Cost: 1 Credit\n\n` +
    `Your Balance: ${user.balance} Credits\n\n` +
    `UPI ID: ${UPI_ID}\n` +
    `UPI Name: ${UPI_NAME}\n\n` +
    `Support: ${SUPPORT_ID}`,
    mainMenu
  );
});

// ================= BALANCE =================

bot.hears('My Credits', (ctx) => {
  const user = getUser(ctx.from.id);

  ctx.reply(
    `YOUR BALANCE\n\n` +
    `Credits: ${user.balance}\n` +
    `Search Cost: 1 Credit`
  );
});

// ================= DEPOSIT =================

bot.hears('Deposit', (ctx) => {
  ctx.reply(
    'SELECT YOUR PACKAGE',
    Markup.inlineKeyboard([
      [Markup.button.callback('₹500 - 4 Credits', 'pay_500')],
      [Markup.button.callback('₹1000 - 10 Credits', 'pay_1000')],
      [Markup.button.callback('₹2000 - 20 Credits', 'pay_2000')]
    ])
  );
});

// ================= PAYMENT QR =================

bot.action(/^pay_(500|1000|2000)$/, async (ctx) => {
  const amount = Number(ctx.match[1]);
  const user = getUser(ctx.from.id);

  user.pendingAmount = amount;
  user.step = null;
  saveDB();

  await ctx.answerCbQuery();

  const upiLink =
    `upi://pay?pa=${encodeURIComponent(UPI_ID)}` +
    `&pn=${encodeURIComponent(UPI_NAME)}` +
    `&am=${amount}&cu=INR` +
    `&tn=${encodeURIComponent('Bot deposit ' + ctx.from.id)}`;

  const qrBuffer = await QRCode.toBuffer(upiLink, {
    width: 450,
    margin: 2
  });

  await ctx.replyWithPhoto(
    { source: qrBuffer },
    {
      caption:
        `UPI PAYMENT DETAILS\n\n` +
        `Amount: ₹${amount}\n` +
        `Credits: ${PACKAGES[amount]}\n\n` +
        `UPI ID: ${UPI_ID}\n` +
        `Name: ${UPI_NAME}\n\n` +
        `1. QR scan karke payment karein.\n` +
        `2. Payment ke baad I Have Paid dabayein.\n` +
        `3. UTR submit karein.\n\n` +
        `Admin payment verify karega.`,
      ...Markup.inlineKeyboard([
        [Markup.button.callback('I Have Paid', 'submit_utr')]
      ])
    }
  );
});

// ================= SUBMIT UTR =================

bot.action('submit_utr', async (ctx) => {
  const user = getUser(ctx.from.id);

  await ctx.answerCbQuery();

  if (!PACKAGES[user.pendingAmount]) {
    return ctx.reply('Please select a deposit package first.');
  }

  user.step = 'utr';
  saveDB();

  ctx.reply(
    `₹${user.pendingAmount} payment ka UTR / Transaction ID bhejein.`
  );
});

// ================= ADMIN APPROVE =================

bot.action(/^approve_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin can approve!', {
      show_alert: true
    });
  }

  const payment = db.payments[ctx.match[1]];

  if (!payment || payment.status !== 'pending') {
    return ctx.answerCbQuery('Already processed!');
  }

  payment.status = 'approved';

  const target = getUser(payment.userId);
  const credits = PACKAGES[payment.amount];

  target.balance += credits;
  target.pendingAmount = 0;

  saveDB();

  await ctx.answerCbQuery('Approved!');

  await ctx.editMessageText(
    `PAYMENT APPROVED\n\n` +
    `User: ${payment.userId}\n` +
    `Amount: ₹${payment.amount}\n` +
    `Credits: ${credits}\n` +
    `UTR: ${payment.utr}`
  );

  await bot.telegram.sendMessage(
    payment.userId,
    `PAYMENT SUCCESSFUL!\n\n` +
    `${credits} Credits added.\n` +
    `New Balance: ${target.balance}`
  );
});

// ================= ADMIN REJECT =================

bot.action(/^reject_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin can reject!', {
      show_alert: true
    });
  }

  const payment = db.payments[ctx.match[1]];

  if (!payment || payment.status !== 'pending') {
    return ctx.answerCbQuery('Already processed!');
  }

  payment.status = 'rejected';
  saveDB();

  await ctx.answerCbQuery('Rejected!');

  await ctx.editMessageText(
    `PAYMENT REJECTED\n\n` +
    `User: ${payment.userId}\n` +
    `Amount: ₹${payment.amount}\n` +
    `UTR: ${payment.utr}`
  );

  await bot.telegram.sendMessage(
    payment.userId,
    `Payment verify nahi ho payi.\nSupport: ${SUPPORT_ID}`
  );
});

// ================= SEARCH =================

bot.hears('Search (1 Credit)', (ctx) => {
  const user = getUser(ctx.from.id);

  if (user.balance < SEARCH_COST) {
    return ctx.reply(
      'Insufficient credits!\nPlease deposit credits first.'
    );
  }

  user.step = 'aadhaar';
  saveDB();

  ctx.reply(
    'Authorized lookup ke liye apna input bhejein.'
  );
});

// ================= AUTHORIZED API =================

async function fetchAuthorizedResult(input) {
  if (!KYC_API_URL || !KYC_API_KEY) {
    return null;
  }

  try {
    const response = await fetch(KYC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${KYC_API_KEY}`
      },
      body: JSON.stringify({
        input,
        consent: true
      })
    });

    if (!response.ok) return null;

    return await response.json();

  } catch (error) {
    console.error('API Error:', error.message);
    return null;
  }
}

// ================= QR TO BANK DETAILS =================

bot.hears('QR to Bank Details', (ctx) => {
  const user = getUser(ctx.from.id);

  user.step = 'qr';
  saveDB();

  ctx.reply(
    'Apna UPI QR image bhejein.\n' +
    'Main QR mein encoded UPI ID, payee name aur amount read karne ke liye scanner integration use kar sakta hoon.\n' +
    'Private bank account details retrieve nahi hongi.'
  );
});

// ================= HELP =================

bot.hears('Help & Support', (ctx) => {
  ctx.reply(
    `HELP & SUPPORT\n\n` +
    `New User: 1 Free Credit\n` +
    `₹500: 4 Credits\n` +
    `₹1000: 10 Credits\n` +
    `₹2000: 20 Credits\n\n` +
    `Per Search: 1 Credit\n` +
    `Failed Search: Automatic Refund\n\n` +
    `UPI ID: ${UPI_ID}\n` +
    `UPI Name: ${UPI_NAME}\n` +
    `Support: ${SUPPORT_ID}`
  );
});

// ================= TEXT HANDLER =================

bot.on('text', async (ctx) => {
  const user = getUser(ctx.from.id);
  const message = ctx.message.text.trim();

  // UTR submission

  if (user.step === 'utr') {

    if (!/^[A-Za-z0-9]{6,30}$/.test(message)) {
      return ctx.reply('Valid transaction reference ID bhejein.');
    }

    const amount = user.pendingAmount;

    if (!PACKAGES[amount]) {
      user.step = null;
      saveDB();
      return ctx.reply('Invalid deposit package. Try again.');
    }

    const payId = `${ctx.from.id}_${Date.now()}`;

    db.payments[payId] = {
      userId: String(ctx.from.id),
      amount,
      utr: message,
      status: 'pending'
    };

    user.step = null;
    saveDB();

    await ctx.reply(
      'UTR received!\nAdmin payment verify karega.'
    );

    await bot.telegram.sendMessage(
      ADMIN_ID,
      `NEW PAYMENT REQUEST\n\n` +
      `User: ${ctx.from.id}\n` +
      `Amount: ₹${amount}\n` +
      `Credits: ${PACKAGES[amount]}\n` +
      `UTR: ${message}`,
      Markup.inlineKeyboard([
        [
          Markup.button.callback('Approve', `approve_${payId}`),
          Markup.button.callback('Reject', `reject_${payId}`)
        ]
      ])
    );

    return;
  }

  // Authorized lookup

  if (user.step === 'aadhaar') {

    user.step = null;

    if (user.balance < SEARCH_COST) {
      saveDB();
      return ctx.reply('Insufficient credits.');
    }

    user.balance -= SEARCH_COST;
    saveDB();

    await ctx.reply('Processing...');

    const result = await fetchAuthorizedResult(message);

    if (!result) {
      user.balance += SEARCH_COST;
      saveDB();

      return ctx.reply(
        `No verified result.\n` +
        `1 Credit refunded.\n` +
        `Balance: ${user.balance}`
      );
    }

    return ctx.reply(
      'Authorized API response received. Configure the API response mapping before displaying any personal data.'
    );
  }
});

// ================= PHOTO HANDLER =================

bot.on('photo', async (ctx) => {
  const user = getUser(ctx.from.id);

  if (user.step !== 'qr') return;

  user.step = null;
  saveDB();

  ctx.reply(
    'QR image received. A QR decoding library and safe UPI field parser are still required to extract its encoded details.'
  );
});

// ================= RENDER SERVER =================

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.send('Telegram Bot is running successfully!');
});

app.listen(PORT, () => {
  console.log(`Server started on port ${PORT}`);
});

// ================= BOT LAUNCH =================

bot.launch()
  .then(() => console.log('Bot is live!'))
  .catch((error) => console.error('Bot launch error:', error));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
+= SEARCH_COST;
      saveDB();
      return ctx.reply(
        `Result nahi mila! *₹${SEARCH_COST} auto-refund* kar diya gaya.\nBalance: *₹${user.balance}*`,
        { parse_mode: 'Markdown' }
      );
    }

    return ctx.reply(
      `Result mil gaya!\nAadhaar: \`XXXX-XXXX-${text.slice(-4)}\`\nPAN: \`${pan}\`\n\nRemaining Balance: *₹${user.balance}*`,
      { parse_mode: 'Markdown' }
    );
  }
});

// Render health-check server
const app = express();
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Aadhaar to PAN Bot is running!'));
app.listen(PORT, () => console.log(`Server started on port ${PORT}`));

bot.launch().then(() => console.log('Bot is live!'));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
