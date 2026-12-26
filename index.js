
const TelegramBot = require("node-telegram-bot-api");
const QrCode = require("qrcode-reader");
const Jimp = require("jimp");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  console.error("BOT_TOKEN environment variable missing");
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(
    msg.chat.id,
    "Welcome!\n\nApna UPI ya Bank QR code photo upload karein. Main QR mein encoded details scan karke bataunga."
  );
});

bot.on("photo", async (msg) => {
  const chatId = msg.chat.id;

  try {
    await bot.sendMessage(chatId, "QR scan ho raha hai...");

    const photos = msg.photo;
    const photo = photos[photos.length - 1];

    const fileLink = await bot.getFileLink(photo.file_id);
    const response = await fetch(fileLink);
    
    if (!response.ok) {
      throw new Error("Image download failed");
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const image = await Jimp.read(buffer);

    const qr = new QrCode();

    const result = await new Promise((resolve, reject) => {
      qr.callback = (err, value) => {
        if (err) return reject(err);
        if (!value) return reject(new Error("QR not detected"));
        resolve(value.result);
      };

      qr.decode(image.bitmap);
    });

    let output = "QR DETAILS FOUND\n\n";
    output += result + "\n\n";

    if (result.startsWith("upi://")) {
      const params = new URL(result).searchParams;

      output += "UPI DETAILS\n";
      output += "UPI ID: " + (params.get("pa") || "Not available") + "\n";
      output += "Name: " + (params.get("pn") || "Not available") + "\n";
      output += "Amount: " + (params.get("am") || "Not specified") + "\n";
    }

    await bot.sendMessage(chatId, output);

  } catch (error) {
    console.error(error);
    bot.sendMessage(
      chatId,
      "QR scan nahi ho paya. Clear QR image bhejiye."
    );
  }
});

bot.on("polling_error", (error) => {
  console.error("Polling error:", error.message);
});

console.log("QR Bank Details Bot is running...");
