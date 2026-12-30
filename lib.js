const CHANNELS = {
  meta:        { name: 'Meta', cpr: 40, share: .25, why: 'Broad reach and interest targeting' },
  linkedin:    { name: 'LinkedIn', cpr: 85, share: .25, why: 'Job-title targeting for working professionals' },
  google:      { name: 'Google Search', cpr: 55, share: .25, why: 'Captures people already searching' },
  retargeting: { name: 'Retargeting', cpr: 30, share: .15, why: 'Returning visitors convert more cheaply' },
  email:       { name: 'Email', cpr: 15, share: .10, why: 'Existing inquiries already know us' },
  organic:     { name: 'Organic social', cpr: 25, share: 0, why: 'No media cost; supports paid channels' }
};

const recommend = b => Object.entries(CHANNELS).map(([id, c]) =>
  ({ id, name: c.name, cpr: c.cpr, audience: b.audience, why: c.why, budget: Math.round(b.budget * c.share) }));

const template = {
  async generate(kind, b, n) {
    const cta = ['Save your seat', 'Register today', 'Join us live'][n % 3];
    if (kind === 'google') return { headline: `${b.program} ${b.eventType}`.slice(0, 30), description: `${cta}. ${b.title} on ${b.date}.`.slice(0, 90) };
    if (kind === 'form') return { fields: 'name, email, email_consent', consentLabel: 'I agree to receive emails from Connected University.' };
    return { headline: b.title, description: `${cta}: ${b.program} ${b.eventType} on ${b.date}, for ${b.audience}.` };
  }
};

// Optional provider with the same interface; the form always comes from the template.
const llm = key => ({
  async generate(kind, b, n) {
    if (kind === 'form') return template.generate(kind, b, n);
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.LLM_MODEL || 'claude-haiku-5-5', max_tokens: 1000, messages: [{ role: 'user',
        content: `Write ${kind} copy (variant ${n}) for this event: ${JSON.stringify(b)}. No promises of admission or outcomes. ${kind === 'google' ? 'Headline max 30 chars, description max 90.' : ''} Reply with only JSON: {"headline":"","description":""}` }] })
    });
    if (!res.ok) throw new Error('LLM request failed');
    const text = (await res.json()).content.map(c => c.text || '').join('');
    const out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    return { headline: String(out.headline), description: String(out.description) };
  }
});

const PROMISE = /guarantee|assured|(you will|you'll) (be admitted|get (in|a job|hired|promoted))|(admission|placement|salary) (is )?(promised|certain)|100% (placement|admission)/i;

function check(kind, c) {
  const errors = [];
  if (Object.values(c).some(v => PROMISE.test(v))) errors.push('Remove promises of admission or outcomes.');
  if (kind === 'google') {
    if ((c.headline || '').length > 30) errors.push('Headline is over 30 characters.');
    if ((c.description || '').length > 90) errors.push('Description is over 90 characters.');
  }
  if (kind === 'form') {
    const fields = String(c.fields || '').split(',').map(s => s.trim());
    if (!fields.includes('email_consent') || !c.consentLabel?.trim()) errors.push('Form needs an email-consent field and label.');
  } else if (!c.headline?.trim() || !c.description?.trim()) errors.push('Copy cannot be empty.');
  return errors;
}

module.exports = { recommend, check, template, llm };
