export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const { title, message, url } = req.body || {};
  if (!message) return res.status(400).json({ error: 'Message is required' });

  const API_KEY = process.env.ONESIGNAL_API_KEY;
  if (!API_KEY) return res.status(500).json({ error: 'ONESIGNAL_API_KEY missing in Vercel' });

  try {
    const response = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Key ${API_KEY}`
      },
      body: JSON.stringify({
        app_id: '33018aaa-c80e-4493-bdc2-cbff04928b16',
        target_channel: 'push',
        included_segments: ["Total Subscriptions"],
        headings: { en: title || 'Principal Notice — Hindu College, Amritsar' },
        contents: { en: message },
        url: url || 'https://hca-erp.vercel.app'
      })
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data });
    return res.status(200).json({ success: true, data });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
