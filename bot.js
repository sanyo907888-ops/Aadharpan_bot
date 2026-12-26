const { Telegraf, Markup } = require('telegraf');
const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');

// ====== SETTINGS (Render Environment Variables se bhi badal sakte hain) ======
const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_ID || '8792043395');
const UPI_ID = process.env.UPI_ID || 'mrfactfree-5@okaxis';
const UPI_NAME = process.env.UPI_NAME || 'Sany Khan';
const SUPPORT_ID = '@Aaizensasukemm';
// Optional: apni PhonePe/GPay QR photo ka direct link dalna ho to yahan set karein
// Khali chhodne par bot UPI_ID se automatic scannable QR bana dega
const CUSTOM_QR_URL = process.env.CUSTOM_QR_URL || 'https://ibb.co/zWXGMKYY'; 

const MIN_DEPOSIT = 500;
const SEARCH_COST = 5;

// Authorized / consent-based KYC API details
const KYC_API_URL = process.env.KYC_API_URL || '';
const KYC_API_KEY = process.env.KYC_API_KEY || '';

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN missing hai! Render Environment Variables mein BOT_TOKEN add karein.');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// Simple JSON database
const DB_FILE = './db.json';
let db = fs.existsSync(DB_FILE)
  ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
  : { users: {}, payments: {} };

if (!db.users) db = { users: db, payments: {} };

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function getUser(id) {
  if (!db.users[id]) {
    db.users[id] = {
      balance: 0,
      unlocked: false,
      step: null, // null | 'aadhaar' | 'utr'
      pendingAmount: 0,
    };
    saveDB();
  }
  return db.users[id];
}

// Authorized API se PAN fetch karne ka function
async function fetchPanFromAadhaar(aadhaar) {
  if (!KYC_API_URL || !KYC_API_KEY) return null;

  try {
    const res = await fetch(KYC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${KYC_API_KEY}`,
      },
      body: JSON.stringify({ aadhaar_number: aadhaar }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.pan || data?.data?.pan_number || null;
  } catch (err) {
    console.error('API Error:', err.message);
    return null;
  }
}

// Main Menu Keyboard
const mainMenu = Markup.keyboard([
  ['Search PAN (₹5)', 'My Balance'],
  ['Deposit (Min ₹500)', 'Help'],
]).resize();

// /start
bot.start((ctx) => {
  const user = getUser(ctx.from.id);
  user.step = null;
  saveDB();

  ctx.reply(
    `Welcome to *Aadhaar to PAN* Bot!\n\n` +
      `Service activate karne ke liye minimum *₹${MIN_DEPOSIT}* QR/UPI se deposit karein.\n` +
      `Payment verify hone ke baad hi service unlock hogi.\n\n` +
      `Per Search: *₹${SEARCH_COST}* (Result na aaye to *₹${SEARCH_COST} auto-refund*)\n` +
      `Balance: *₹${user.balance}*\n` +
      `Status: *${user.unlocked ? 'Active' : 'Locked'}*`,
    { parse_mode: 'Markdown', ...mainMenu }
  );
});

// My Balance
bot.hears('My Balance', (ctx) => {
  const user = getUser(ctx.from.id);
  ctx.reply(
    `Balance: *₹${user.balance}*\n` +
      `Status: *${user.unlocked ? 'Active' : 'Locked'}*\n` +
      `User ID: \`${ctx.from.id}\``,
    { parse_mode: 'Markdown' }
  );
});

// Deposit button -> Amount options
bot.hears('Deposit (Min ₹500)', (ctx) => {
  ctx.reply(
    `Kitna deposit karna hai? (Minimum *₹${MIN_DEPOSIT}*)`,
    {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('₹500', 'pay_500'),
          Markup.button.callback('₹1000', 'pay_1000'),
          Markup.button.callback('₹2000', 'pay_2000'),
        ],
      ]),
    }
  );
});

// QR Code generate & send
bot.action(/^pay_(\d+)$/, async (ctx) => {
  const amount = Number(ctx.match[1]);
  const user = getUser(ctx.from.id);
  user.pendingAmount = amount;
  user.step = null;
  saveDB();

  await ctx.answerCbQuery();

  const upiLink =
    `upi://pay?pa=${encodeURIComponent(UPI_ID)}` +
    `&pn=${encodeURIComponent(UPI_NAME)}` +
    `&am=${amount}&cu=INR&tn=${encodeURIComponent('Aadhaar to PAN Wallet ' + ctx.from.id)}`;

  const caption =
    `*UPI / QR Payment — ₹${amount}*\n\n` +
    `Name: *${UPI_NAME}*\n` +
    `UPI ID: \`${UPI_ID}\`\n\n` +
    `1. Is QR ko scan karke *₹${amount}* pay karein.\n` +
    `2. Payment complete hone ke baad neeche *"I Have Paid"* button dabayein.\n\n` +
    `_Payment verify hone ke baad hi aapka account activate hoga._`;

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('I Have Paid (Submit UTR)', 'submit_utr')],
  ]);

  if (CUSTOM_QR_URL) {
    await ctx.replyWithPhoto(CUSTOM_QR_URL, {
      caption,
      parse_mode: 'Markdown',
      ...buttons,
    });
  } else {
    const qrBuffer = await QRCode.toBuffer(upiLink, { width: 420, margin: 2 });
    await ctx.replyWithPhoto(
      { source: qrBuffer },
      { caption, parse_mode: 'Markdown', ...buttons }
    );
  }
});

// "I Have Paid" button click -> ask UTR
bot.action('submit_utr', async (ctx) => {
  const user = getUser(ctx.from.id);
  await ctx.answerCbQuery();

  if (!user.pendingAmount || user.pendingAmount < MIN_DEPOSIT) {
    return ctx.reply(`Pehle Deposit button se amount select karein (Min ₹${MIN_DEPOSIT}).`);
  }

  user.step = 'utr';
  saveDB();
  ctx.reply(
    `Apne *₹${user.pendingAmount}* payment ka *12-digit UTR / Transaction ID* bhejein:`,
    { parse_mode: 'Markdown' }
  );
});

// Admin Approve button
bot.action(/^approve_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin can approve!', { show_alert: true });
  }

  const payId = ctx.match[1];
  const payment = db.payments[payId];
  if (!payment || payment.status !== 'pending') {
    return ctx.answerCbQuery('Already processed!');
  }

  payment.status = 'approved';
  const targetUser = getUser(payment.userId);
  targetUser.balance += payment.amount;
  targetUser.unlocked = true;
  targetUser.pendingAmount = 0;
  saveDB();

  await ctx.answerCbQuery('Approved!');
  await ctx.editMessageText(
    `APPROVED — User \`${payment.userId}\` | ₹${payment.amount} | UTR: \`${payment.utr}\``,
    { parse_mode: 'Markdown' }
  );

  await bot.telegram.sendMessage(
    payment.userId,
    `Payment verified! *₹${payment.amount}* add ho gaya hai.\nAapki service ab *Active* hai! Total Balance: *₹${targetUser.balance}*`,
    { parse_mode: 'Markdown' }
  );
});

// Admin Reject button
bot.action(/^reject_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin can reject!', { show_alert: true });
  }

  const payId = ctx.match[1];
  const payment = db.payments[payId];
  if (!payment || payment.status !== 'pending') {
    return ctx.answerCbQuery('Already processed!');
  }

  payment.status = 'rejected';
  saveDB();

  await ctx.answerCbQuery('Rejected!');
  await ctx.editMessageText(
    `REJECTED — User \`${payment.userId}\` | ₹${payment.amount} | UTR: \`${payment.utr}\``,
    { parse_mode: 'Markdown' }
  );

  await bot.telegram.sendMessage(
    payment.userId,
    `Aapki ₹${payment.amount} payment (UTR: \`${payment.utr}\`) verify nahi ho payi.\nSahi UTR ke saath dubara try karein ya admin se contact karein.`,
    { parse_mode: 'Markdown' }
  );
});

// Search PAN button
bot.hears('Search PAN (₹5)', (ctx) => {
  const user = getUser(ctx.from.id);

  if (!user.unlocked) {
    return ctx.reply(
      `Service abhi *Locked* hai.\nPehle *Deposit (Min ₹${MIN_DEPOSIT})* karke payment verify karwayein.`,
      { parse_mode: 'Markdown' }
    );
  }

  if (user.balance < SEARCH_COST) {
    return ctx.reply(
      `Balance kam hai (₹${user.balance}). Kam se kam ₹${SEARCH_COST} chahiye.`
    );
  }

  user.step = 'aadhaar';
  saveDB();
  ctx.reply('Apna *12-digit Aadhaar Number* bhejein (bina space ke):', {
    parse_mode: 'Markdown',
  });
});

// Help
bot.hears('Help', (ctx) => {
  ctx.reply(
    `1. Minimum ₹${MIN_DEPOSIT} QR/UPI se deposit karein.\n` +
      `2. Payment verify hone ke baad hi service active hogi.\n` +
      `3. Per search ₹${SEARCH_COST} katega.\n` +
      `4. Result na aane par ₹${SEARCH_COST} turant refund hoga.`
  );
});

// Handle UTR & Aadhaar text input
bot.on('text', async (ctx) => {
  const user = getUser(ctx.from.id);
  const text = ctx.message.text.trim();

  // Case 1: User UTR bhej raha hai
  if (user.step === 'utr') {
    if (text.length < 6) {
      return ctx.reply('Sahi UTR / Transaction ID bhejein.');
    }

    const payId = `${ctx.from.id}_${Date.now()}`;
    const amount = user.pendingAmount;
    db.payments[payId] = {
      userId: String(ctx.from.id),
      name: ctx.from.first_name || 'User',
      amount,
      utr: text,
      status: 'pending',
    };
    user.step = null;
    saveDB();

    await ctx.reply(
      `UTR mil gaya! *₹${amount}* ki payment check ki ja rahi hai.\nApprove hote hi aapka bot active ho jayega.`,
      { parse_mode: 'Markdown' }
    );

    if (ADMIN_ID) {
      await bot.telegram.sendMessage(
        ADMIN_ID,
        `*New UPI Payment Request*\nUser: ${ctx.from.first_name} (\`${ctx.from.id}\`)\nAmount: *₹${amount}*\nUTR: \`${text}\`\n\nApne UPI app mein check karke button dabayein:`,
        {
          parse_mode: 'Markdown',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('Approve', `approve_${payId}`),
              Markup.button.callback('Reject', `reject_${payId}`),
            ],
          ]),
        }
      );
    }
    return;
  }

  // Case 2: User Aadhaar number bhej raha hai
  if (user.step === 'aadhaar') {
    if (!/^\d{12}$/.test(text)) {
      return ctx.reply('Galat Aadhaar number! Sirf 12 digits bina space ke bhejein.');
    }

    user.step = null;

    if (user.balance < SEARCH_COST) {
      saveDB();
      return ctx.reply('Insufficient balance.');
    }

    user.balance -= SEARCH_COST;
    saveDB();

    await ctx.reply('Search chal raha hai, wait karein...');

    const pan = await fetchPanFromAadhaar(text);

    if (!pan) {
      user.balance += SEARCH_COST;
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
