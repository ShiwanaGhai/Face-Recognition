const cfg = window.APP_CONFIG || {};
const MATCH_THRESHOLD = cfg.MATCH_THRESHOLD ?? 0.45;
const MIN_SCORE = 0.6, MAX_SAMPLES = 40;
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
const KEY = 'faceMemoryPeople';
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hasUrl = typeof cfg.SUPABASE_URL === 'string' && cfg.SUPABASE_URL.trim() && !cfg.SUPABASE_URL.includes('PASTE');
const hasKey = typeof cfg.SUPABASE_ANON_KEY === 'string' && cfg.SUPABASE_ANON_KEY.trim() && !cfg.SUPABASE_ANON_KEY.includes('PASTE');
const cloudOn = hasUrl && hasKey;
const sb = cloudOn && window.supabase ? window.supabase.createClient(cfg.SUPABASE_URL.trim(), cfg.SUPABASE_ANON_KEY.trim()) : null;

let session = null, people = [], current = null, history = [];
let unknownCount = 0, knownCount = 0, candidateId = null, noFace = 0, ignoreUntil = 0;
let registering = false, busy = false, sending = false;
let voiceOn = localStorage.getItem('fmVoice') !== 'off';

/* ---------- language ---------- */
$('lang').value = localStorage.getItem('fmLang') || 'en-IN';
$('lang').onchange = () => localStorage.setItem('fmLang', $('lang').value);
const lang = () => $('lang').value;
const TXT = {
  'en-IN': {
    welcome: n => `Welcome back, ${n}!`, last: d => ` Last time we met was ${d}.`,
    remember: f => ` I remember: ${f}.`, how: ' How are you today?',
    unknown: "Hello! I don't think we've met. Please tell me your name and a bit about yourself — type it or use the microphone.",
    nice: n => `Nice to meet you, ${n}! I'll remember you next time.`,
    steps: ['Look straight at the camera', 'Slowly turn your head a little to the left', 'Now a little to the right', 'Tilt your head slightly up', 'Tilt your head slightly down']
  },
  'hi-IN': {
    welcome: n => `वापसी पर स्वागत है, ${n}!`, last: d => ` पिछली बार हम ${d} को मिले थे।`,
    remember: f => ` मुझे याद है: ${f}।`, how: ' आज आप कैसे हैं?',
    unknown: 'नमस्ते! लगता है हम पहले नहीं मिले। कृपया अपना नाम और अपने बारे में कुछ बताइए — टाइप करें या माइक्रोफोन इस्तेमाल करें।',
    nice: n => `आपसे मिलकर खुशी हुई, ${n}! मैं आपको अगली बार याद रखूँगा।`,
    steps: ['सीधे कैमरे की ओर देखिए', 'धीरे से सिर थोड़ा बाईं ओर घुमाइए', 'अब थोड़ा दाईं ओर', 'सिर थोड़ा ऊपर करिए', 'सिर थोड़ा नीचे करिए']
  }
};
const T = () => TXT[lang()] || TXT['en-IN'];

/* ---------- helpers ---------- */
const show = id => $(id).classList.remove('hidden');
const hide = id => $(id).classList.add('hidden');
const setStatus = t => $('status').textContent = t;
const round = d => Array.from(d, x => +x.toFixed(4));

const escHtml = s => String(s || '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inlineMd(s) {
  return escHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

function renderMarkdown(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  const parts = src.split(/(```[\s\S]*?```)/g);
  return parts.map(part => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const code = part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
      return `<pre><code>${escHtml(code)}</code></pre>`;
    }
    const lines = part.split('\n');
    const out = [];
    let listType = null;
    const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
    for (const line of lines) {
      const h = line.match(/^(#{1,4})\s+(.+)/);
      const ul = line.match(/^\s*[-*•]\s+(.+)/);
      const ol = line.match(/^\s*\d+[.)]\s+(.+)/);
      if (h) { closeList(); out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); }
      else if (ul) {
        if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
        out.push(`<li>${inlineMd(ul[1])}</li>`);
      } else if (ol) {
        if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
        out.push(`<li>${inlineMd(ol[1])}</li>`);
      } else if (!line.trim()) {
        closeList();
      } else {
        closeList();
        out.push(`<p>${inlineMd(line)}</p>`);
      }
    }
    closeList();
    return out.join('');
  }).join('');
}

function stripMarkdownForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (code snippet) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function updateVoiceBtn() {
  $('voiceToggleBtn').textContent = voiceOn ? '🔊 Voice on' : '🔇 Voice off';
}
updateVoiceBtn();
$('voiceToggleBtn').onclick = () => {
  voiceOn = !voiceOn;
  localStorage.setItem('fmVoice', voiceOn ? 'on' : 'off');
  if (!voiceOn && 'speechSynthesis' in window) speechSynthesis.cancel();
  updateVoiceBtn();
};

function say(text, log = true) {
  if (log) addLog('bot', text);
  if (voiceOn && 'speechSynthesis' in window) {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(cleanText.slice(0, 500));
      u.lang = lang();
      speechSynthesis.speak(u);
    } catch {}
  }
}

function addLog(who, text, extraClass = '') {
  const p = document.createElement('div');
  p.className = `msg ${who}${extraClass ? ' ' + extraClass : ''}`;
  if (who === 'bot' && !extraClass) p.innerHTML = renderMarkdown(text);
  else p.textContent = text;
  $('log').appendChild(p);
  $('log').scrollTop = $('log').scrollHeight;
  return p;
}

function updateSyncUI() {
  const badge = $('chatModeBadge');
  if (!sb) {
    $('whereStored').textContent = 'in this browser only';
    $('mode').textContent = '💾 This device only (cloud sync not configured — check config.js)';
    hide('logoutBtn'); hide('signInAgainBtn');
    badge.textContent = 'Offline basic mode'; badge.className = 'badge warn';
    return;
  }
  if (session) {
    $('whereStored').textContent = 'in your private cloud account (Supabase)';
    $('mode').textContent = '☁️ Synced as ' + session.user.email;
    show('logoutBtn'); hide('signInAgainBtn');
    if (cfg.USE_LLM === false) {
      badge.textContent = 'AI disabled in config'; badge.className = 'badge warn';
    } else {
      badge.textContent = '✨ AI Chat'; badge.className = 'badge ai';
    }
  } else {
    $('whereStored').textContent = 'in this browser only';
    $('mode').textContent = '💾 This device only — sign in to sync & enable AI chat';
    hide('logoutBtn'); show('signInAgainBtn');
    badge.textContent = 'Offline basic mode (sign in for AI)'; badge.className = 'badge warn';
  }
}

/* ---------- storage (Supabase when signed in, else localStorage) ---------- */
const fromRow = r => ({ id: r.id, name: r.name, descriptors: r.descriptors || [], facts: r.facts || [],
  visits: r.visits || 1, lastSeen: r.last_seen ? new Date(r.last_seen).getTime() : null });

async function loadPeople() {
  if (session && sb) {
    const { data, error } = await sb.from('people').select('*');
    if (error) throw error;
    return data.map(fromRow);
  }
  return JSON.parse(localStorage.getItem(KEY) || '[]');
}
async function persist(p) {
  if (session && sb) {
    const row = { name: p.name, descriptors: p.descriptors, facts: p.facts, visits: p.visits,
                  last_seen: new Date(p.lastSeen || Date.now()).toISOString() };
    if (p.id) {
      const { error } = await sb.from('people').update(row).eq('id', p.id);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from('people').insert(row).select().single();
      if (error) throw error;
      p.id = data.id;
    }
  } else {
    if (!p.id) p.id = 'p' + Date.now();
    localStorage.setItem(KEY, JSON.stringify(people));
  }
}
async function removePerson(p) {
  if (session && sb) { const { error } = await sb.from('people').delete().eq('id', p.id); if (error) throw error; }
  people = people.filter(x => x.id !== p.id);
  if (!session) localStorage.setItem(KEY, JSON.stringify(people));
}

/* ---------- auth ---------- */
async function initAuth() {
  if (!sb) {
    show('consent');
    updateSyncUI();
    return;
  }
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    session = data.session;
    sb.auth.onAuthStateChange((_e, s) => {
      session = s;
      updateSyncUI();
    });
    session ? afterAuth() : show('authCard');
  } catch (e) {
    console.error('Auth init failed:', e);
    show('authCard');
    $('authMsg').textContent = 'Could not connect to Supabase: ' + (e.message || e);
  }
}
function afterAuth() {
  hide('authCard'); show('consent');
  updateSyncUI();
}
$('signInBtn').onclick = async () => {
  $('authMsg').textContent = 'Signing in…';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  if (error) return $('authMsg').textContent = error.message;
  $('authMsg').textContent = '';
  session = data.session; afterAuth();
};
$('signUpBtn').onclick = async () => {
  $('authMsg').textContent = 'Creating account…';
  const { data, error } = await sb.auth.signUp({ email: $('email').value.trim(), password: $('password').value });
  if (error) return $('authMsg').textContent = error.message;
  if (data.session) { $('authMsg').textContent = ''; session = data.session; afterAuth(); }
  else $('authMsg').textContent = 'Account created. Check your email to confirm, then press Sign in.';
};
$('skipBtn').onclick = () => { session = null; afterAuth(); };
$('signInAgainBtn').onclick = () => location.reload();
$('logoutBtn').onclick = async () => { if (sb) await sb.auth.signOut(); location.reload(); };

/* ---------- start ---------- */
$('agree').onchange = e => $('startBtn').disabled = !e.target.checked;
$('startBtn').onclick = async () => {
  $('loadMsg').textContent = 'Loading face models (first time takes a few seconds)…';
  try {
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)]);
    people = await loadPeople();
    $('video').srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
  } catch (e) { $('loadMsg').textContent = 'Error: ' + e.message + ' (camera needs HTTPS or localhost)'; return; }
  hide('consent'); show('app');
  updateSyncUI();
  setInterval(loop, 700);
};
initAuth();

/* ---------- face recognition ---------- */
const detect = () => faceapi.detectSingleFace($('video'), new faceapi.TinyFaceDetectorOptions()).withFaceLandmarks().withFaceDescriptor();

function matchPerson(desc) {
  if (!people.length) return null;
  const labeled = people.filter(p => p.descriptors.length)
    .map(p => new faceapi.LabeledFaceDescriptors(String(p.id), p.descriptors.map(d => new Float32Array(d))));
  if (!labeled.length) return null;
  const best = new faceapi.FaceMatcher(labeled, MATCH_THRESHOLD).findBestMatch(desc);
  return best.label === 'unknown' ? null : people.find(p => String(p.id) === best.label);
}

async function loop() {
  if (busy || registering || !$('video').videoWidth) return;
  busy = true;
  try {
    const r = await detect();
    if (!r || r.detection.score < MIN_SCORE) {
      setStatus('No face seen'); unknownCount = knownCount = 0; candidateId = null;
      if (++noFace > 40 && current) { current = null; history = []; hide('chat'); }
      return;
    }
    noFace = 0;
    const p = matchPerson(r.descriptor);
    if (p) {
      unknownCount = 0;
      if (candidateId === p.id) knownCount++; else { candidateId = p.id; knownCount = 1; }
      setStatus('I see ' + p.name);
      if (knownCount >= 3 && current?.id !== p.id) greet(p);
    } else {
      knownCount = 0; candidateId = null; unknownCount++;
      setStatus('New face…');
      if (unknownCount >= 4 && Date.now() > ignoreUntil) startRegistration();
    }
  } catch (e) { console.error(e); } finally { busy = false; }
}

async function greet(p) {
  current = p; history = []; $('log').innerHTML = ''; show('chat'); hide('register');
  updateSyncUI();
  const last = p.lastSeen;
  p.visits = (p.visits || 1) + 1; p.lastSeen = Date.now();
  persist(p).catch(console.error);
  let msg = T().welcome(p.name);
  if (last) msg += T().last(new Date(last).toLocaleString(lang()));
  if (p.facts.length) {
    const f = p.facts[Math.floor(Math.random() * p.facts.length)];
    msg += T().remember(lang() === 'en-IN' ? toSecondPerson(f) : f);
  }
  const fullGreeting = msg + T().how;
  history.push({ role: 'assistant', content: fullGreeting });
  say(fullGreeting);
}

function startRegistration() {
  registering = true; current = null;
  show('register'); hide('chat');
  say(T().unknown);
}
$('cancelBtn').onclick = () => { registering = false; unknownCount = 0; ignoreUntil = Date.now() + 30000; hide('register'); };

/* Guided capture: several head angles, only good-quality detections */
async function guidedCapture() {
  const out = [];
  for (const step of T().steps) {
    setStatus(step); say(step, false); await sleep(2200);
    for (let i = 0; i < 3; i++) {
      const r = await detect();
      if (r && r.detection.score >= MIN_SCORE) out.push(round(r.descriptor));
      await sleep(300);
    }
  }
  setStatus('Done ✔');
  return out;
}

$('saveBtn').onclick = async () => {
  const name = $('nameInput').value.trim();
  if (!name) return alert('Please enter your name');
  $('saveBtn').disabled = true; $('saveBtn').textContent = 'Scanning… follow the instructions';
  const samples = await guidedCapture();
  $('saveBtn').disabled = false; $('saveBtn').textContent = 'Save & remember me';
  if (samples.length < 8) return alert('Could not see your face clearly. Improve the light, face the camera and try again.');
  const facts = $('infoInput').value.split(/[.\n!।]+/).map(s => s.trim()).filter(Boolean);
  const p = { name, descriptors: samples, facts, visits: 1, lastSeen: Date.now() };
  try { people.push(p); await persist(p); }
  catch (e) { people = people.filter(x => x !== p); return alert('Could not save: ' + e.message); }
  registering = false; current = p; history = []; $('log').innerHTML = '';
  hide('register'); show('chat'); updateSyncUI();
  $('nameInput').value = $('infoInput').value = '';
  const nice = T().nice(name);
  history.push({ role: 'assistant', content: nice });
  say(nice);
};

$('moreBtn').onclick = async () => {
  if (!current) return alert('Look at the camera until I recognise you first.');
  registering = true;
  const more = await guidedCapture();
  registering = false;
  current.descriptors = current.descriptors.concat(more).slice(-MAX_SAMPLES);
  try { await persist(current); say('Thanks! I can recognise you better now.'); } catch (e) { alert(e.message); }
};

/* ---------- conversation ---------- */
function toSecondPerson(t) {
  return t.replace(/\bI am\b/gi, 'you are').replace(/\bI'm\b/gi, "you're").replace(/\bmy\b/gi, 'your')
          .replace(/\bmine\b/gi, 'yours').replace(/\bme\b/gi, 'you').replace(/\bI\b/gi, 'you');
}
const STOP = new Set(['what','is','my','the','a','do','you','know','about','me','i','am','of','are','who','where','when','how','did','tell']);

function ruleReply(text) {
  const t = text.toLowerCase().trim(), p = current;
  if (!p) return "I don't know who you are yet. Please look at the camera.";
  if (/^(hi|hello|hey)\b/.test(t)) return `Hello ${p.name}! What would you like to talk about?`;
  if (/what('s| is) my name|who am i/.test(t)) return `You are ${p.name}.`;
  if (/how many times|how often/.test(t)) return `We have met ${p.visits} time(s).`;
  if (/what do you know|what do you remember|tell me about me/.test(t))
    return p.facts.length ? 'I remember: ' + p.facts.map(toSecondPerson).join('; ') + '.' : 'You have not told me anything yet.';
  const rem = t.match(/^(?:remember(?: that)?|note(?: that)?)\s+(.+)/);
  if (rem) { p.facts.push(text.replace(/^(remember( that)?|note( that)?)\s+/i, '')); persist(p).catch(console.error); return 'Got it, I will remember that.'; }
  if (/^(what|who|where|when|which|do you|did i|how)\b/.test(t) || t.endsWith('?')) {
    const words = t.replace(/[^a-z0-9 ]/g, '').split(' ').filter(w => w && !STOP.has(w));
    const hits = p.facts.filter(f => words.some(w => f.toLowerCase().includes(w)));
    return hits.length ? hits.map(toSecondPerson).join('; ') + '.' : "I don't remember anything about that. You can tell me and I'll remember.";
  }
  if (/\b(i am|i'm|i like|i love|i hate|i have|i work|i live|my )/.test(t)) {
    p.facts.push(text.trim()); persist(p).catch(console.error); return `Thanks for telling me, ${p.name}. I'll remember that.`;
  }
  return p.facts.length ? `Interesting, ${p.name}. By the way, I remember ${toSecondPerson(p.facts[Math.floor(Math.random()*p.facts.length)])}.` : `Tell me more, ${p.name}.`;
}

async function askLLM(text) {
  let token = session?.access_token;
  if (sb && !token) {
    const { data } = await sb.auth.getSession();
    session = data?.session || null;
    token = session?.access_token;
    updateSyncUI();
  }
  if (!token || cfg.USE_LLM === false) return null;

  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({
      message: text,
      history: history.slice(-24),
      language: lang(),
      person: { name: current.name, facts: current.facts.slice(-50), visits: current.visits, lastSeen: current.lastSeen }
    })
  });

  let d = null;
  try { d = await r.json(); } catch {}
  if (!r.ok) {
    const reason = [d?.error, d?.detail].filter(Boolean).join(' — ') || `HTTP ${r.status}`;
    throw new Error(`AI error (${r.status}): ${reason}`);
  }
  const fresh = (d.new_facts || []).filter(f => f && !current.facts.includes(f));
  if (fresh.length) { current.facts.push(...fresh); persist(current).catch(console.error); }
  history.push({ role: 'user', content: text }, { role: 'assistant', content: d.reply });
  return d.reply;
}

function autoGrowInput() {
  const el = $('msgInput');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
}

async function send() {
  if (sending) return;
  const v = $('msgInput').value.trim(); if (!v) return;
  addLog('user', v);
  $('msgInput').value = '';
  autoGrowInput();
  if (!current) return say(ruleReply(v));

  sending = true;
  $('sendBtn').disabled = true;
  const thinkingEl = session && cfg.USE_LLM !== false ? addLog('bot', 'Thinking…', 'thinking') : null;
  let out = null;
  let llmError = null;
  try {
    out = await askLLM(v);
  } catch (e) {
    llmError = e.message || String(e);
    console.error('LLM unavailable:', llmError);
  } finally {
    if (thinkingEl) thinkingEl.remove();
    sending = false;
    $('sendBtn').disabled = false;
  }

  if (out) {
    say(out);
  } else {
    if (llmError) {
      addLog('system', `⚠️ ${llmError}`);
      $('chatModeBadge').textContent = 'AI error — check console/env';
      $('chatModeBadge').className = 'badge warn';
    }
    say(ruleReply(v));
  }
}

$('sendBtn').onclick = send;
$('msgInput').oninput = autoGrowInput;
$('msgInput').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
};
$('clearChatBtn').onclick = () => {
  history = [];
  $('log').innerHTML = '';
  if (current) {
    const msg = `Fresh chat started, ${current.name}. Ask me anything!`;
    history.push({ role: 'assistant', content: msg });
    addLog('bot', msg);
  }
  updateSyncUI();
};

/* ---------- speech input ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
document.querySelectorAll('.mic').forEach(btn => btn.onclick = () => {
  if (!SR) return alert('Speech input works in Chrome, Edge or Safari. Please type instead.');
  const rec = new SR(); rec.lang = lang(); rec.interimResults = false;
  btn.classList.add('listening');
  rec.onresult = e => {
    const el = $(btn.dataset.target), txt = e.results[0][0].transcript;
    el.value = el.tagName === 'TEXTAREA' && el.value && btn.dataset.target !== 'msgInput' ? el.value + '. ' + txt : txt;
    if (btn.dataset.target === 'msgInput') send();
  };
  rec.onend = rec.onerror = () => btn.classList.remove('listening');
  rec.start();
});

/* ---------- data controls ---------- */
$('exportBtn').onclick = () => {
  const safe = people.map(p => ({ name: p.name, facts: p.facts, visits: p.visits, lastSeen: p.lastSeen }));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(safe, null, 2)], { type: 'application/json' }));
  a.download = 'memories.json'; a.click();
};
$('forgetBtn').onclick = async () => {
  if (!current || !confirm('Forget ' + current.name + '?')) return;
  try { await removePerson(current); } catch (e) { return alert(e.message); }
  current = null; hide('chat');
};
$('wipeBtn').onclick = async () => {
  if (!confirm('Delete ALL stored faces and memories?')) return;
  try {
    if (session && sb) { const { error } = await sb.from('people').delete().not('id', 'is', null); if (error) throw error; }
    else localStorage.removeItem(KEY);
  } catch (e) { return alert(e.message); }
  location.reload();
};
