
import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.disable("x-powered-by");
app.use(express.json({ limit: "30kb" }));

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

// Basic per-IP request limiting
const requests = new Map();

function rateLimit(req, res, next) {
  const ip = req.ip;
  const now = Date.now();

  const recent = (requests.get(ip) || []).filter(
    time => now - time < 60000
  );

  if (recent.length >= 20) {
    return res.status(429).json({
      error: "Too many requests. Please wait a minute."
    });
  }

  recent.push(now);
  requests.set(ip, recent);
  next();
}

// Serve website
app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// Server status
app.get("/api/status", (req, res) => {
  res.json({
    online: true,
    openAI: Boolean(openai),
    elevenLabs: Boolean(process.env.ELEVENLABS_API_KEY),
    voiceConfigured: Boolean(
      process.env.ELEVENLABS_API_KEY &&
      process.env.ELEVENLABS_VOICE_ID
    )
  });
});

// AI chat
app.post("/api/chat", rateLimit, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        error: "OpenAI API key is not configured."
      });
    }

    const { message, history = [] } = req.body;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "Please enter a message."
      });
    }

    if (message.length > 6000) {
      return res.status(400).json({
        error: "Message is too long."
      });
    }

    const safeHistory = Array.isArray(history)
      ? history.slice(-10).filter(item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string"
        ).map(item => ({
          role: item.role,
          content: item.content.slice(0, 4000)
        }))
      : [];

    const response = await openai.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      instructions:
        "You are JARVIS, a helpful, intelligent personal AI assistant. " +
        "Be clear, friendly, accurate and concise. " +
        "Never claim to have performed an action you have not performed.",
      input: [
        ...safeHistory,
        { role: "user", content: message.trim() }
      ]
    });

    res.json({
      reply: response.output_text || "I couldn't generate a response."
    });

  } catch (error) {
    console.error("Chat error:", error.message);

    res.status(500).json({
      error: "JARVIS couldn't process that message. Check your API configuration."
    });
  }
});

// ElevenLabs voice
app.post("/api/voice", rateLimit, async (req, res) => {
  try {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    const voiceId = process.env.ELEVENLABS_VOICE_ID;
    const { text } = req.body;

    if (!apiKey || !voiceId) {
      return res.status(503).json({
        error: "ElevenLabs is not configured."
      });
    }

    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 1000
    ) {
      return res.status(400).json({
        error: "Please provide text under 1000 characters."
      });
    }

    const response = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          text: text.trim(),
          model_id: "eleven_multilingual_v2"
        })
      }
    );

    if (!response.ok) {
      console.error("ElevenLabs error:", response.status);

      return res.status(502).json({
        error: "ElevenLabs couldn't generate the voice."
      });
    }

    const audio = Buffer.from(await response.arrayBuffer());

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    res.send(audio);

  } catch (error) {
    console.error("Voice error:", error.message);

    res.status(500).json({
      error: "Voice generation failed."
    });
  }
});

// Friendly unknown API route response
app.use("/api", (req, res) => {
  res.status(404).json({
    error: "JARVIS API endpoint not found."
  });
});

// Start server
app.listen(PORT, "0.0.0.0", () => {
  console.log(`JARVIS server running on port ${PORT}`);
});
