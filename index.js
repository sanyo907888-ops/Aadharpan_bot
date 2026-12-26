
const { Telegraf, Markup } = require('telegraf');
const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

// =============== SETTINGS ===============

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

const PORT = process.env.PORT || 3000;

if (!BOT_TOKEN || !ADMIN_ID) {
  console.error('BOT_TOKEN or ADMIN_ID missing!');
  process.exit(1);
}

// =============== DATABASE ===============

const DB_FILE = path.join(__dirname, 'db.json');

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));

      if (data.users && data.payments) return data;
    }
  } catch (error) {
    console.error('Database error:', error.message);
  }

  return { users: {}, payments: {} };
}

const db = loadDB();

function saveDB() {
  const temp = DB_FILE + '.tmp';

  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DB_FILE);
}

function getUser(id) {
  const key = String(id);

  if (!db.users[key]) {
    db.users[key] = {
      balance: 1,
      step: null,
      pendingAmount: 0,
      freeCreditGiven: true
    };

    saveDB();
  }

  return db.users[key];
}

// =============== BOT ===============

const bot = new Telegraf(BOT_TOKEN);

const mainMenu = Markup.keyboard([
  ['🔎 Search', '💰 My Credits'],
  ['💳 Deposit', '📷 QR to UPI'],
  ['☎️ Help & Support']
]).resize();

// =============== START ===============

bot.start(async (ctx) => {
  const user = getUser(ctx.from.id);

  user.step = null;
  saveDB();

  await ctx.reply(
    `WELCOME!\n\n` +
    `🎁 New User Bonus: 1 Credit\n` +
    `🔎 Search Cost: 1 Credit\n\n` +
    `💰 Your Balance: ${user.balance} Credits\n\n` +
    `UPI: ${UPI_ID}\n` +
    `Name: ${UPI_NAME}\n` +
    `Support: ${SUPPORT_ID}`,
    mainMenu
  );
});

// =============== BALANCE ===============

bot.hears('💰 My Credits', async (ctx) => {
  const user = getUser(ctx.from.id);

  ctx.reply(
    `YOUR ACCOUNT\n\n` +
    `Available Credits: ${user.balance}\n` +
    `Per Search: ${SEARCH_COST} Credit`
  );
});

// =============== DEPOSIT ===============

bot.hears('💳 Deposit', async (ctx) => {
  ctx.reply(
    'SELECT DEPOSIT PACKAGE',
    Markup.inlineKeyboard([
      [Markup.button.callback('₹500 - 4 Credits', 'pay_500')],
      [Markup.button.callback('₹1000 - 10 Credits', 'pay_1000')],
      [Markup.button.callback('₹2000 - 20 Credits', 'pay_2000')]
    ])
  );
});

// =============== PAYMENT QR ===============

bot.action(/^pay_(500|1000|2000)$/, async (ctx) => {
  try {
    const amount = Number(ctx.match[1]);
    const user = getUser(ctx.from.id);

    user.pendingAmount = amount;
    user.step = null;
    saveDB();

    await ctx.answerCbQuery();

    const upiLink =
      `upi://pay?pa=${encodeURIComponent(UPI_ID)}` +
      `&pn=${encodeURIComponent(UPI_NAME)}` +
      `&am=${amount}&cu=INR`;

    const qr = await QRCode.toBuffer(upiLink, {
      width: 450,
      margin: 2
    });

    await ctx.replyWithPhoto(
      { source: qr },
      {
        caption:
          `PAYMENT DETAILS\n\n` +
          `Amount: ₹${amount}\n` +
          `Credits: ${PACKAGES[amount]}\n\n` +
          `UPI ID: ${UPI_ID}\n` +
          `Name: ${UPI_NAME}\n\n` +
          `Payment karne ke baad button dabayein.`,
        ...Markup.inlineKeyboard([
          [Markup.button.callback('I Have Paid', 'submit_utr')]
        ])
      }
    );

  } catch (error) {
    console.error('QR error:', error.message);
    await ctx.reply('QR generate nahi hua. Please try again.');
  }
});

// =============== UTR ===============

bot.action('submit_utr', async (ctx) => {
  const user = getUser(ctx.from.id);

  await ctx.answerCbQuery();

  if (!PACKAGES[user.pendingAmount]) {
    return ctx.reply('Pehle deposit package select karein.');
  }

  user.step = 'utr';
  saveDB();

  ctx.reply('Apna transaction UTR / Reference ID bhejein.');
});

// =============== ADMIN APPROVE ===============

bot.action(/^approve_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin!', { show_alert: true });
  }

  const payment = db.payments[ctx.match[1]];

  if (!payment || payment.status !== 'pending') {
    return ctx.answerCbQuery('Already processed!');
  }

  payment.status = 'approved';

  const user = getUser(payment.userId);
  const credits = PACKAGES[payment.amount];

  user.balance += credits;
  user.pendingAmount = 0;

  saveDB();

  await ctx.answerCbQuery('Payment approved!');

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
    `Balance: ${user.balance}`
  );
});

// =============== ADMIN REJECT ===============

bot.action(/^reject_(.+)$/, async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('Only admin!', { show_alert: true });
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

// =============== SEARCH ===============

bot.hears('🔎 Search', async (ctx) => {
  const user = getUser(ctx.from.id);

  if (user.balance < SEARCH_COST) {
    return ctx.reply('Insufficient credits. Please deposit first.');
  }

  user.step = 'search';
  saveDB();

  ctx.reply(
    'Authorized service ka search input bhejein. Personal identification numbers yahan share na karein.'
  );
});

// =============== QR TO UPI ===============

bot.hears('📷 QR to UPI', async (ctx) => {
  const user = getUser(ctx.from.id);

  user.step = 'qr';
  saveDB();

  ctx.reply(
    'UPI QR image bhejein. QR mein encoded public payment details read karne ka scanner integration abhi configure karna baaki hai.'
  );
});

// =============== SUPPORT ===============

bot.hears('☎️ Help & Support', async (ctx) => {
  ctx.reply(`SUPPORT\n\nContact: ${SUPPORT_ID}`);
});

// =============== TEXT HANDLER ===============

bot.on('text', async (ctx) => {
  const user = getUser(ctx.from.id);
  const message = ctx.message.text.trim();

  if (user.step === 'utr') {
    if (!/^[A-Za-z0-9]{6,30}$/.test(message)) {
      return ctx.reply('Valid transaction reference ID bhejein.');
    }

    const amount = user.pendingAmount;

    if (!PACKAGES[amount]) {
      user.step = null;
      saveDB();
      return ctx.reply('Invalid package. Please try again.');
    }

    const duplicate = Object.values(db.payments).some(
      p => p.utr.toLowerCase() === message.toLowerCase()
    );

    if (duplicate) {
      return ctx.reply('This UTR has already been submitted.');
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

    await ctx.reply('UTR received. Admin verification pending.');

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

  if (user.step === 'search') {
    user.step = null;
    saveDB();

    return ctx.reply(
      'Search service is not connected yet. No credit was deducted. Please contact support: ' + SUPPORT_ID
    );
  }

  if (user.step === 'qr') {
    return ctx.reply('Please upload a QR image instead of text.');
  }
});

// =============== ERROR HANDLER ===============

bot.catch((error, ctx) => {
  console.error('Bot error:', error.message);
});

// =============== RENDER SERVER ===============

const app = express();

app.get('/', (req, res) => {
  res.send('Telegram Bot is Running!');
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// =============== LAUNCH ===============

bot.launch()
  .then(() => console.log('Bot started successfully!'))
  .catch(error => console.error('Launch error:', error));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
