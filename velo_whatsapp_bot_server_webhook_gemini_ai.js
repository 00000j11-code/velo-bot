/**
 * Velo Personal Assistant - WhatsApp Cloud API Webhook Server
 * -----------------------------------------------------------
 * שרת זה מחבר את מספר ה-WhatsApp Business שלך ישירות למוח של Velo (Gemini AI + חיפוש חי ברשת).
 * כל הודעת ווטסאפ נכנסת מעובדת בזמן אמת ונענית אוטומטית בתוך השיחה בווטסאפ.
 */

const express = require('express');
require('dotenv').config();

const app = express();
app.use(express.json());

// משתני סביבה שיש להגדיר ב-Render.com
const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || 'velo_secret_verify_token_2026';
const WHATSAPP_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;       // מ-Meta Developer Portal
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID; // מזהה מספר הטלפון ב-Meta
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;            // מפתח Gemini AI

// זיכרון שיחה קצר לכל משתמש לפי מספר הטלפון שלו
const userSessions = new Map();

// שלב 1: אימות ה-Webhook מול Meta
app.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
        console.log('✅ Velo Webhook verified successfully with Meta!');
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
});

// שלב 2: קבלת הודעות נכנסות מווטסאפ ומענה אוטומטי
app.post('/webhook', async (req, res) => {
    res.sendStatus(200);

    try {
        const body = req.body;
        if (body.object !== 'whatsapp_business_account') return;

        const entry = body.entry?.[0];
        const changes = entry?.changes?.[0];
        const value = changes?.value;
        const message = value?.messages?.[0];

        if (!message || message.type !== 'text') return;

        const senderPhone = message.from;
        const userText = message.text.body;
        const messageId = message.id;

        console.log(`📩 Incoming WhatsApp from ${senderPhone}: "${userText}"`);

        await markMessageAsRead(messageId);
        const veloReply = await askVeloBrain(senderPhone, userText);
        await sendWhatsAppMessage(senderPhone, veloReply);

    } catch (error) {
        console.error('❌ Error processing WhatsApp webhook:', error);
    }
});

// המוח של Velo: פנייה ל-Gemini API עם שמירת היסטוריה וחיפוש חי ברשת
async function askVeloBrain(userId, userText) {
    if (!GEMINI_API_KEY) {
        return "⚠️ Velo Server Error: GEMINI_API_KEY is missing in environment variables.";
    }

    if (!userSessions.has(userId)) {
        userSessions.set(userId, []);
    }
    const history = userSessions.get(userId);

    history.push({
        role: 'user',
        parts: [{ text: userText }]
    });

    if (history.length > 12) {
        history.splice(0, history.length - 12);
    }

    const systemPrompt = `You are Velo, a personal AI assistant operating directly inside WhatsApp.
- Keep responses concise, structured, and easy to read on a mobile WhatsApp screen (use *bold* with single asterisks for WhatsApp formatting, and clean bullet points).
- Use Google Search grounding whenever real-time info (flights, prices, news, weather, places) is needed.
- Respond in the exact language the user wrote in (Hebrew, Arabic, or English).`;

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;

    const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: history,
            tools: [{ google_search: {} }],
            systemInstruction: {
                parts: [{ text: systemPrompt }]
            }
        })
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Gemini API failed (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text || "מצטער, לא הצלחתי לעבד את הבקשה כרגע. נסה שוב.";

    history.push({
        role: 'model',
        parts: [{ text: replyText }]
    });

    return replyText;
}

// שליחת הודעת טקסט בחזרה למשתמש דרך WhatsApp Cloud API
async function sendWhatsAppMessage(toPhone, text) {
    if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
        console.warn('⚠️ Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID. Reply:', text);
        return;
    }

    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${WHATSAPP_TOKEN}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toPhone,
            type: 'text',
            text: {
                preview_url: true,
                body: text
            }
        })
    });

    if (!response.ok) {
        const err = await response.text();
        console.error('❌ Failed to send WhatsApp message:', err);
    } else {
        console.log(`✅ Velo replied to ${toPhone}`);
    }
}

// סימון הודעה כנקראה (V כחול)
async function markMessageAsRead(messageId) {
    if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) return;

    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;
    await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${WHATSAPP_TOKEN}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            messaging_product: 'whatsapp',
            status: 'read',
            message_id: messageId
        })
    }).catch(() => {});
}

// נקודת בדיקת תקינות השרת
app.get('/', (req, res) => {
    res.send('🟢 Velo WhatsApp Assistant Server is running!');
});

app.listen(PORT, () => {
    console.log(`🚀 Velo WhatsApp Server listening on port ${PORT}`);
});