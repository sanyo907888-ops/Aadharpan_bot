const TelegramBot = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || "");
const UPI_ID = process.env.UPI_ID || "9395257818@okbizaxis";
const UPI_NAME = process.env.UPI_NAME || "Sany Khan";

if (!TOKEN || !ADMIN_ID) {
  console.error("Please set BOT_TOKEN and ADMIN_ID in Render Environment.");
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });
const DB_FILE = path.join(__dirname, "db.json");

function loadDB() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    return { users: {}, awaitingPayment: {}, pendingPayments: {} };
  }
}

let db = loadDB();

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function getUser(id) {
  const key = String(id);
  if (!db.users[key]) {
    db.users[key] = { credits: 1, freeUsed: true };
    saveDB();
  }
  return db.users[key];
}

function mainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: "📷 QR to Bank Details" }, { text: "💳 Buy Credits" }],
        [{ text: "👛 My Credits" }, { text: "🧑‍💻 Customer Care" }]
      ],
      resize_keyboard: true
    }
  };
}

function isAdmin(id) {
  return String(id) === ADMIN_ID;
}

bot.onText(/^\/start$/, async (msg) => {
  const user = getUser(msg.from.id);
  await bot.sendMessage(
    msg.chat.id,
    `Welcome!\n\nAapka balance: ${user.credits} credit(s).\n\nQR to Bank Details select karke QR photo bhejiye. Admin manually check karke aapko reply karega.`,
    mainKeyboard()
  );
});

bot.onText(/^\/reply\s+(\d+)\s+([\s\S]+)/, async (msg, match) => {
  if (!isAdmin(msg.from.id)) return bot.sendMessage(msg.chat.id, "Not authorized.");
  const customerId = match[1];
  const replyText = match[2].trim();

  try {
    await bot.sendMessage(customerId, "📩 Admin reply:\n\n" + replyText);
    await bot.sendMessage(msg.chat.id, "✅ Reply customer ko bhej diya.");
  } catch (err) {
    await bot.sendMessage(msg.chat.id, "Reply nahi bheja ja saka: " + err.message);
  }
});

bot.onText(/^\/credits\s+(\d+)\s+(\d+)$/, async (msg, match) => {
  if (!isAdmin(msg.from.id)) return;
  const customerId = match[1];
  const amount = Number(match[2]);
  if (!Number.isInteger(amount) || amount < 0) return bot.sendMessage(msg.chat.id, "Amount valid nahi hai.");
  const user = getUser(customerId);
  user.credits += amount;
  saveDB();
  await bot.sendMessage(msg.chat.id, `✅ ${amount} credits customer ${customerId} ko add kar diye.`);
  await bot.sendMessage(customerId, `🎉 Admin ne aapke account mein ${amount} credits add kiye.\nBalance: ${user.credits}`);
});

bot.onText(/^\/refund\s+(\d+)$/, async (msg, match) => {
  if (!isAdmin(msg.from.id)) return;
  const customerId = match[1];
  const user = getUser(customerId);
  user.credits += 1;
  saveDB();
  await bot.sendMessage(msg.chat.id, `✅ 1 credit refund kiya. Customer: ${customerId}`);
  await bot.sendMessage(customerId, `↩️ Aapka 1 credit refund kar diya gaya.\nBalance: ${user.credits}`);
});

bot.on("callback_query", async (query) => {
  if (!isAdmin(query.from.id)) {
    return bot.answerCallbackQuery(query.id, { text: "Not authorized." });
  }

  const [action, paymentId] = String(query.data || "").split(":");
  const payment = db.pendingPayments[paymentId];

  if (!payment || payment.status !== "pending") {
    return bot.answerCallbackQuery(query.id, { text: "Request already handled." });
  }

  if (action === "approve") {
    const user = getUser(payment.userId);
    user.credits += payment.credits;
    payment.status = "approved";
    saveDB();

    await bot.sendMessage(payment.userId,
      `✅ Payment approved!\n${payment.credits} credits add ho gaye.\nCurrent balance: ${user.credits}`
    );
    await bot.sendMessage(ADMIN_ID, `Approved: ${payment.userId} — ${payment.amount} INR`);
    await bot.answerCallbackQuery(query.id, { text: "Approved" });
  } else if (action === "reject") {
    payment.status = "rejected";
    saveDB();
    await bot.sendMessage(payment.userId, "❌ Payment request reject kar di gayi. Support ke liye Customer Care use karein.");
    await bot.sendMessage(ADMIN_ID, `Rejected: ${payment.userId} — ${payment.amount} INR`);
    await bot.answerCallbackQuery(query.id, { text: "Rejected" });
  }
});

bot.on("message", async (msg) => {
  if (!msg || !msg.from || !msg.chat) return;
  if (msg.text && msg.text.startsWith("/")) return;
  if (isAdmin(msg.from.id)) return;

  const chatId = msg.chat.id;
  const userId = String(msg.from.id);
  const user = getUser(userId);
  const text = (msg.text || "").trim();

  if (text === "👛 My Credits") {
    return bot.sendMessage(chatId, `Aapke paas ${user.credits} credit(s) hain.`, mainKeyboard());
  }

  if (text === "💳 Buy Credits") {
    return bot.sendMessage(chatId,
      "Credit package select karein:",
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "₹500 = 4 Credits", callback_data: "package:500" }],
            [{ text: "₹1000 = 10 Credits", callback_data: "package:1000" }],
            [{ text: "₹2000 = 20 Credits", callback_data: "package:2000" }]
          ]
        }
      }
    );
  }

  if (text === "📷 QR to Bank Details") {
    return bot.sendMessage(chatId, "Ab apna QR code photo ke roop mein bhejiye. 1 credit per QR request lagega.", mainKeyboard());
  }

  if (text === "🧑‍💻 Customer Care") {
    return bot.sendMessage(chatId, "Apna message yahan bhejiye. Admin manually check karke bot ke through reply karega.", mainKeyboard());
  }

  // Payment proof upload: user must select a package first.
  if (msg.photo && db.awaitingPayment[userId]) {
    const order = db.awaitingPayment[userId];
    const paymentId = `${Date.now()}_${userId}`;
    db.pendingPayments[paymentId] = {
      userId,
      amount: order.amount,
      credits: order.credits,
      status: "pending"
    };
    delete db.awaitingPayment[userId];
    saveDB();

    await bot.sendMessage(chatId, "✅ Payment proof admin ko bhej diya. Approval ke baad credits add honge.");
    await bot.sendPhoto(ADMIN_ID, msg.photo[msg.photo.length - 1].file_id, {
      caption: `💳 Payment verification\nCustomer ID: ${userId}\nAmount: ₹${order.amount}\nCredits: ${order.credits}\nPayment ID: ${paymentId}`,
      reply_markup: {
        inline_keyboard: [[
          { text: "✅ Approve", callback_data: `approve:${paymentId}` },
          { text: "❌ Reject", callback_data: `reject:${paymentId}` }
        ]]
      }
    });
    return;
  }

  // Customer QR image: forward to admin for manual processing.
  if (msg.photo) {
    if (user.credits < 1) {
      return bot.sendMessage(chatId, "Aapke credits khatam ho gaye hain. Buy Credits se package lein.", mainKeyboard());
    }
    user.credits -= 1;
    saveDB();

    await bot.sendMessage(chatId, `✅ QR request admin ko bhej di gayi.\n1 credit use hua. Balance: ${user.credits}`);
    await bot.sendPhoto(ADMIN_ID, msg.photo[msg.photo.length - 1].file_id, {
      caption: `📷 Customer QR request\nCustomer ID: ${userId}\nName: ${msg.from.first_name || "Customer"}\nUsername: ${msg.from.username ? "@" + msg.from.username : "Not available"}\n\nReply command:\n/reply ${userId} Your message here\n\nIf request cannot be completed, use:\n/refund ${userId}`
    });
    return;
  }

  // Customer-care text: forward to admin, no automatic answer.
  if (text) {
    await bot.sendMessage(ADMIN_ID,
      `🧑‍💻 Customer Care message\nCustomer ID: ${userId}\nName: ${msg.from.first_name || "Customer"}\nMessage: ${text}\n\nReply:\n/reply ${userId} Your message here`
    );
    await bot.sendMessage(chatId, "✅ Aapka message admin ko bhej diya gaya. Admin manually reply karega.", mainKeyboard());
  }
});

// Package selection callback
bot.on("callback_query", async (query) => {
  if (isAdmin(query.from.id)) return;
  const [type, amountText] = String(query.data || "").split(":");
  if (type !== "package") return;

  const packages = {
    "500": { amount: 500, credits: 4 },
    "1000": { amount: 1000, credits: 10 },
    "2000": { amount: 2000, credits: 20 }
  };
  const selected = packages[amountText];
  if (!selected) return;

  const userId = String(query.from.id);
  db.awaitingPayment[userId] = selected;
  saveDB();

  await bot.sendMessage(query.message.chat.id,
    `Payment details:\n\nUPI ID: ${UPI_ID}\nName: ${UPI_NAME}\nAmount: ₹${selected.amount}\nCredits: ${selected.credits}\n\nPayment karne ke baad payment screenshot yahan photo ke roop mein bhejiye. Admin verify karega.`,
    mainKeyboard()
  );
  await bot.answerCallbackQuery(query.id);
});

bot.on("polling_error", (err) => console.error("Polling error:", err.message));
console.log("Bot is running.");
