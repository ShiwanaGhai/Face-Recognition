
const cfg = window.APP_CONFIG || {};
const MATCH_THRESHOLD = cfg.MATCH_THRESHOLD ?? 0.45;
const MIN_SCORE = 0.6, MAX_SAMPLES = 40;
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
const KEY = 'faceMemoryPeople';
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cloudOn = !!cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes('PASTE');
const sb = cloudOn ? supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

let session = null, people = [], current = null, history = [];
let unknownCount = 0, knownCount = 0, candidateId = null, noFace = 0, ignoreUntil = 0;
let registering = false, busy = false;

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
function say(text, log = true) {
  if (log) addLog('bot', text);
  if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = lang(); speechSynthesis.speak(u);
  }
}
function addLog(who, text) {
  const p = document.createElement('div'); p.className = who; p.textContent = text;
  $('log').appendChild(p); $('log').scrollTop = 1e6;
}

/* ---------- storage (Supabase when signed in, else localStorage) ---------- */
const fromRow = r => ({ id: r.id, name: r.name, descriptors: r.descriptors || [], facts: r.facts || [],
  visits: r.visits || 1, lastSeen: r.last_seen ? new Date(r.last_seen).getTime() : null });

async function loadPeople() {
  if (session) {
    const { data, error } = await sb.from('people').select('*');
    if (error) throw error;
    return data.map(fromRow);
  }
  return JSON.parse(localStorage.getItem(KEY) || '[]');
}
async function persist(p) {
  if (session) {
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
  if (session) { const { error } = await sb.from('people').delete().eq('id', p.id); if (error) throw error; }
  people = people.filter(x => x.id !== p.id);
  if (!session) localStorage.setItem(KEY, JSON.stringify(people));
}

/* ---------- auth ---------- */
async function initAuth() {
  if (!cloudOn) { show('consent'); $('mode').textContent = '💾 This device only (cloud sync not configured)'; return; }
  const { data } = await sb.auth.getSession();
  session = data.session;
  sb.auth.onAuthStateChange((_e, s) => { session = s; });
  session ? afterAuth() : show('authCard');
}
function afterAuth() {
  hide('authCard'); show('consent');
  $('whereStored').textContent = session ? 'in your private cloud account (Supabase)' : 'in this browser only';
  $('mode').textContent = session ? '☁️ Synced as ' + session.user.email : '💾 This device only';
  if (session) show('logoutBtn');
}
$('signInBtn').onclick = async () => {
  const { data, error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) return $('authMsg').textContent = error.message;
  session = data.session; afterAuth();
};
$('signUpBtn').onclick = async () => {
  const { data, error } = await sb.auth.signUp({ email: $('email').value, password: $('password').value });
  if (error) return $('authMsg').textContent = error.message;
  if (data.session) { session = data.session; afterAuth(); }
  else $('authMsg').textContent = 'Account created. Check your email to confirm, then press Sign in.';
};
$('skipBtn').onclick = () => { session = null; afterAuth(); };
$('logoutBtn').onclick = async () => { await sb.auth.signOut(); location.reload(); };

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
  current = p; history = []; show('chat'); hide('register');
  const last = p.lastSeen;
  p.visits = (p.visits || 1) + 1; p.lastSeen = Date.now();
  persist(p).catch(console.error);
  let msg = T().welcome(p.name);
  if (last) msg += T().last(new Date(last).toLocaleString(lang()));
  if (p.facts.length) {
    const f = p.facts[Math.floor(Math.random() * p.facts.length)];
    msg += T().remember(lang() === 'en-IN' ? toSecondPerson(f) : f);
  }
  say(msg + T().how);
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
  registering = false; current = p; history = [];
  hide('register'); show('chat');
  $('nameInput').value = $('infoInput').value = '';
  say(T().nice(name));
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
          .replace(/\bmine\b/gi, 'yours').replace(/\bme\b/gi, 'you').replace(/\bI\b/g, 'you');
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
  const token = session?.access_token;
  if (!token || cfg.USE_LLM === false) return null;
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ message: text, history: history.slice(-10), language: lang(),
      person: { name: current.name, facts: current.facts.slice(-50), visits: current.visits, lastSeen: current.lastSeen } })
  });
  if (!r.ok) throw new Error('AI server error ' + r.status);
  const d = await r.json();
  const fresh = (d.new_facts || []).filter(f => f && !current.facts.includes(f));
  if (fresh.length) { current.facts.push(...fresh); persist(current).catch(console.error); }
  history.push({ role: 'user', content: text }, { role: 'assistant', content: d.reply });
  return d.reply;
}

async function send() {
  const v = $('msgInput').value.trim(); if (!v) return;
  addLog('user', v); $('msgInput').value = '';
  if (!current) return say(ruleReply(v));
  let out = null;
  try { out = await askLLM(v); } catch (e) { console.warn('LLM unavailable, using simple replies:', e.message); }
  say(out || ruleReply(v));
}
$('sendBtn').onclick = send;
$('msgInput').onkeydown = e => { if (e.key === 'Enter') send(); };

/* ---------- speech input ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
document.querySelectorAll('.mic').forEach(btn => btn.onclick = () => {
  if (!SR) return alert('Speech input works in Chrome, Edge or Safari. Please type instead.');
  const rec = new SR(); rec.lang = lang(); rec.interimResults = false;
  btn.classList.add('listening');
  rec.onresult = e => {
    const el = $(btn.dataset.target), txt = e.results[0][0].transcript;
    el.value = el.tagName === 'TEXTAREA' && el.value ? el.value + '. ' + txt : txt;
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
    if (session) { const { error } = await sb.from('people').delete().not('id', 'is', null); if (error) throw error; }
    else localStorage.removeItem(KEY);
  } catch (e) { return alert(e.message); }
  location.reload();
};
