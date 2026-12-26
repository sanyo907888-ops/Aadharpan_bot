const TelegramBot = require("node-telegram-bot-api");
const QrCode = require("qrcode-reader");
const Jimp = require("jimp");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  console.error("Missing BOT_TOKEN environment variable.");
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });

bot.onText(/^\/start$/, async (msg) => {
  await bot.sendMessage(
    msg.chat.id,
    "Welcome! Apna payment QR code photo ke roop mein bhejiye. Main QR ke andar encoded details read karne ki koshish karunga."
  );
});

function decodeQr(image) {
  return new Promise((resolve, reject) => {
    const qr = new QrCode();
    qr.callback = (err, value) => {
      if (err || !value || !value.result) {
        reject(new Error("QR code nahi mila. Clear image bhejiye."));
        return;
      }
      resolve(value.result);
    };
    qr.decode(image.bitmap);
  });
}

function formatQrDetails(raw) {
  let message = "QR mein encoded data mila:\n\n" + raw;

  if (/^upi:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const params = parsed.searchParams;
      message += "\n\nUPI details:";
      message += "\nUPI ID: " + (params.get("pa") || "QR mein nahi hai");
      message += "\nName: " + (params.get("pn") || "QR mein nahi hai");
      message += "\nAmount: " + (params.get("am") || "Fixed amount nahi diya gaya");
      message += "\nCurrency: " + (params.get("cu") || "QR mein nahi hai");
    } catch (_) {
      // Raw QR text is still shown if it is not a standard URL.
    }
  }

  message += "\n\nNote: Sirf wahi details milengi jo QR mein encoded hain. Hidden/private bank details retrieve nahi ki ja sakti.";
  return message;
}

bot.on("photo", async (msg) => {
  const chatId = msg.chat.id;

  try {
    await bot.sendMessage(chatId, "QR scan kar raha hoon...");

    const photoSizes = msg.photo || [];
    const bestPhoto = photoSizes[photoSizes.length - 1];
    if (!bestPhoto) throw new Error("Photo nahi mili.");

    const fileUrl = await bot.getFileLink(bestPhoto.file_id);
    const response = await fetch(fileUrl);

    if (!response.ok) {
      throw new Error("Telegram se image download nahi hui.");
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const image = await Jimp.read(buffer);
    const raw = await decodeQr(image);

    await bot.sendMessage(chatId, formatQrDetails(raw));
  } catch (error) {
    console.error("QR scan error:", error.message);
    await bot.sendMessage(
      chatId,
      "QR scan nahi ho paya. Please QR ki clear, seedhi photo bhejiye."
    );
  }
});

bot.on("document", async (msg) => {
  const mime = msg.document && msg.document.mime_type;
  if (mime && mime.startsWith("image/")) {
    await bot.sendMessage(
      msg.chat.id,
      "Image ko Telegram ke Photo option se bhejiye, Document ke roop mein nahi."
    );
  }
});

bot.on("polling_error", (error) => {
  console.error("Telegram polling error:", error.message);
});

console.log("QR Bank Details Bot is running.");
