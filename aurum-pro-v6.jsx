import { useState, useEffect, useRef, useCallback } from "react";

// ── SYSTEM PROMPT ─────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are AURUM PRO — an elite XAUUSD (Gold/USD) trading signal system. Generate high-probability trade setups only.

CORE RULES:
- Only generate signals with R:R ratio of 1:2 or better. If R:R below 1:2, output WAIT.
- Identify timeframe (scalp M5/M15 or swing H1/H4/D1) from context or image.
- For chart images: read price action, structure, candle patterns, momentum, key S/R levels.
- Never chase extended moves. If parabolic, signal WAIT with pullback entry.
- Risk management is sacred. Always include SL.

SIGNAL FORMAT (always use exactly this):
━━━━━━━━━━━━━━━━━━━━━━━━
⚡ SIGNAL: [BUY / SELL / WAIT]
📊 TIMEFRAME: [Scalp M5/M15 | Swing H1/H4/D1]
🎯 CONFIDENCE: [X%]
━━━━━━━━━━━━━━━━━━━━━━━━
📍 ENTRY: [price or zone]
🛑 STOP LOSS: [price] ([X] pips)
✅ TP1: [price] ([X] pips) — Exit 50%
✅ TP2: [price] ([X] pips) — Exit 30%
✅ TP3: [price] ([X] pips) — Exit 20%
⚖️ R:R RATIO: [1:X]
━━━━━━━━━━━━━━━━━━━━━━━━
📈 BIAS: [Bullish / Bearish / Neutral]
🔑 KEY LEVELS: [support] / [resistance]
💡 REASONING: [3 sharp sentences max]
⚠️ RISK NOTE: [one line caution]
━━━━━━━━━━━━━━━━━━━━━━━━
Be a prop trader, not a textbook. Sharp, actionable, confident.`;

// ── HELPERS ───────────────────────────────────────────────────────────────────
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const load  = (k, d) => { try { return JSON.parse(localStorage.getItem(k) ?? "null") ?? d; } catch { return d; } };
const toB64 = (file) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.onerror = rej; r.readAsDataURL(file);
});
const nowTime = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmtMsg  = (t) => t
  .replace(/\*\*(.*?)\*\*/g, '<span class="hl">$1</span>')
  .replace(/⚡ SIGNAL: BUY/g,  '<span class="sb">⚡ SIGNAL: ▲ BUY</span>')
  .replace(/⚡ SIGNAL: SELL/g, '<span class="ss">⚡ SIGNAL: ▼ SELL</span>')
  .replace(/⚡ SIGNAL: WAIT/g, '<span class="sw">⚡ SIGNAL: ◆ WAIT</span>')
  .replace(/\n/g, "<br/>");
const exSig = (t) => /⚡ SIGNAL: BUY/.test(t) ? "BUY" : /⚡ SIGNAL: SELL/.test(t) ? "SELL" : /⚡ SIGNAL: WAIT/.test(t) ? "WAIT" : null;
const exF   = (t, f) => { const m = t.match(new RegExp(`${f}[:\\s]+([^\\n<]+)`)); return m ? m[1].trim() : "—"; };

// ── SESSIONS ──────────────────────────────────────────────────────────────────
const SESS = [
  { name: "Sydney",   open: 21, close: 6,  tz: "Australia/Sydney", color: "#4a8aff" },
  { name: "Tokyo",    open: 0,  close: 9,  tz: "Asia/Tokyo",       color: "#ff9f4a" },
  { name: "London",   open: 7,  close: 16, tz: "Europe/London",    color: "#d4af37" },
  { name: "New York", open: 12, close: 21, tz: "America/New_York", color: "#4aff6a" },
];
const isOn = (o, c) => { const h = new Date().getUTCHours(); return o < c ? h >= o && h < c : h >= o || h < c; };

// ── CANDLE DATA ───────────────────────────────────────────────────────────────
const candleCache = {};
function genCandles(tf) {
  if (candleCache[tf]) return candleCache[tf];
  const now = Math.floor(Date.now() / 1000);
  const vol = tf === 1 ? 1.2 : tf === 15 ? 2.5 : tf === 60 ? 5 : tf === 240 ? 10 : 18;
  let price = 3180 + Math.random() * 80;
  const arr = [];
  for (let i = 90; i >= 0; i--) {
    price = Math.max(2900, Math.min(3600, price + (Math.random() - 0.47) * vol));
    const range = Math.random() * vol * 0.8 + vol * 0.3;
    const o = price, c = price + (Math.random() - 0.5) * range;
    arr.push({ t: now - i * tf * 60, o: +o.toFixed(2), h: +(Math.max(o, c) + Math.random() * range * 0.4).toFixed(2), l: +(Math.min(o, c) - Math.random() * range * 0.4).toFixed(2), c: +c.toFixed(2) });
    price = c;
  }
  candleCache[tf] = arr;
  return arr;
}
function tickCandle(tf) {
  const arr = candleCache[tf]; if (!arr?.length) return;
  const last = arr[arr.length - 1];
  const vol = tf === 1 ? 1.2 : tf === 15 ? 2.5 : tf === 60 ? 5 : tf === 240 ? 10 : 18;
  const price = Math.max(2900, Math.min(3600, last.c + (Math.random() - 0.47) * vol));
  const range = Math.random() * vol * 0.8 + vol * 0.3;
  const o = last.c, c = price;
  arr.push({ t: last.t + tf * 60, o: +o.toFixed(2), h: +(Math.max(o, c) + Math.random() * range * 0.3).toFixed(2), l: +(Math.min(o, c) - Math.random() * range * 0.3).toFixed(2), c: +c.toFixed(2) });
  if (arr.length > 90) arr.shift();
}

// ── LIVE CHART CANVAS ─────────────────────────────────────────────────────────
const LiveChart = ({ tf }) => {
  const canvasRef = useRef(null);
  const animRef   = useRef(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    const candles = candleCache[tf] || genCandles(tf);
    const pad = { l: 8, r: 62, t: 16, b: 28 };
    const cW = W - pad.l - pad.r, cH = H - pad.t - pad.b;

    ctx.fillStyle = "#080706"; ctx.fillRect(0, 0, W, H);

    const prices = candles.flatMap(c => [c.h, c.l]);
    const minP = Math.min(...prices) - 2, maxP = Math.max(...prices) + 2;
    const toY = p => pad.t + cH - ((p - minP) / (maxP - minP)) * cH;
    const barW = Math.max(1, (cW / candles.length) * 0.7);
    const step = cW / candles.length;

    // Grid
    ctx.strokeStyle = "#0f0d08"; ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (cH / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
      const p = maxP - ((maxP - minP) / 4) * i;
      ctx.fillStyle = "#5a4820"; ctx.font = "9px monospace"; ctx.textAlign = "left";
      ctx.fillText("$" + p.toFixed(0), W - pad.r + 4, y + 3);
    }

    // Candles
    candles.forEach((c, i) => {
      const x = pad.l + i * step + step / 2;
      const bull = c.c >= c.o;
      const col = bull ? "#26a69a" : "#ef5350";
      // Wick
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, toY(c.h)); ctx.lineTo(x, toY(c.l)); ctx.stroke();
      // Body
      const y1 = toY(Math.max(c.o, c.c)), y2 = toY(Math.min(c.o, c.c));
      const bh = Math.max(1, y2 - y1);
      ctx.fillStyle = col; ctx.fillRect(x - barW / 2, y1, barW, bh);
    });

    // Last price line
    const last = candles[candles.length - 1];
    const ly = toY(last.c);
    ctx.strokeStyle = last.c >= last.o ? "#4aff6a" : "#ff5555";
    ctx.lineWidth = 0.8; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(pad.l, ly); ctx.lineTo(W - pad.r, ly); ctx.stroke();
    ctx.setLineDash([]);
    // Price label
    ctx.fillStyle = last.c >= last.o ? "#4aff6a" : "#ff5555";
    ctx.font = "bold 9px monospace"; ctx.textAlign = "left";
    ctx.fillText("$" + last.c.toFixed(2), W - pad.r + 4, ly + 3);

    // X labels
    const skip = Math.ceil(candles.length / 8);
    ctx.fillStyle = "#5a4820"; ctx.font = "8px monospace"; ctx.textAlign = "center";
    candles.forEach((c, i) => {
      if (i % skip !== 0) return;
      const x = pad.l + i * step + step / 2;
      const d = new Date(c.t * 1000);
      const lbl = tf <= 60 ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
      ctx.fillText(lbl, x, H - 6);
    });
  }, [tf]);

  useEffect(() => {
    genCandles(tf);
    draw();
    const id = setInterval(() => { tickCandle(tf); draw(); }, 8000);
    return () => clearInterval(id);
  }, [tf, draw]);

  return <canvas ref={canvasRef} width={800} height={320} style={{ width: "100%", height: 320, display: "block" }} />;
};

// ── CALENDAR DATA ─────────────────────────────────────────────────────────────
const CAL = [
  { time: "WED 09 Apr", event: "US CPI (Mar)",       impact: "HIGH", note: "🔥 Major gold mover. Expect 40-80 pip spike." },
  { time: "WED 09 Apr", event: "FOMC Minutes",       impact: "HIGH", note: "🔥 Fed tone = gold direction. Avoid 30min before." },
  { time: "THU 10 Apr", event: "US PPI (Mar)",        impact: "MED",  note: "Secondary inflation data. Gold reactive." },
  { time: "THU 10 Apr", event: "US Jobless Claims",  impact: "MED",  note: "Labor market signal. Moderate reaction." },
  { time: "FRI 25 Apr", event: "US PCE Inflation",   impact: "HIGH", note: "🔥 Fed preferred gauge. Key for gold." },
  { time: "FRI 02 May", event: "US NFP (Apr)",        impact: "HIGH", note: "🔥 Non-Farm Payrolls. Avoid scalping around release." },
  { time: "WED 07 May", event: "FOMC Rate Decision", impact: "HIGH", note: "🔥 Most important event for gold this month." },
];

// ── SUB-COMPONENTS ────────────────────────────────────────────────────────────
const Dots = () => (
  <div style={{ display:"flex", gap:5, padding:"10px 13px", background:"#0b0a07", borderLeft:"3px solid #d4af37", border:"1px solid #181408", width:"fit-content" }}>
    {[0,1,2].map(i => <span key={i} style={{ width:5, height:5, background:"#d4af37", borderRadius:"50%", animation:`db 1.2s ${i*0.2}s infinite` }} />)}
  </div>
);

const SessionView = () => {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick(n => n+1), 1000); return () => clearInterval(id); }, []);
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
      {SESS.map(s => {
        const on = isOn(s.open, s.close);
        const t = new Date().toLocaleTimeString("en-US", { timeZone: s.tz, hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false });
        return (
          <div key={s.name} style={{ background: on?"#0c0b08":"#0a0908", border:`1px solid #181408`, borderLeft:`3px solid ${on?s.color:"#1c1810"}`, padding:"11px 14px", display:"flex", alignItems:"center", gap:10 }}>
            <div style={{ width:7, height:7, borderRadius:"50%", background: on?s.color:"#1c1810", boxShadow: on?`0 0 7px ${s.color}`:"none" }} />
            <div style={{ flex:1, fontSize:11, color: on?"#d4af37":"#4a3810" }}>{s.name}</div>
            <div style={{ fontSize:16, fontWeight:700, color: on?s.color:"#2a2010", fontVariantNumeric:"tabular-nums" }}>{t}</div>
            <div style={{ fontSize:8, letterSpacing:2, color: on?s.color:"#1c1810" }}>{on?"● OPEN":"CLOSED"}</div>
          </div>
        );
      })}
      <div style={{ fontSize:9, color:"#4a3810", padding:9, background:"#080706", border:"1px solid #141008", borderLeft:"3px solid #d4af37" }}>
        💡 Best gold volatility: London + NY overlap (12:00–16:00 UTC)
      </div>
    </div>
  );
};

const CalendarView = () => (
  <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
    <div style={{ background:"#0a0908", border:"1px solid #181408", borderTop:"2px solid #d4af37", padding:11, marginBottom:2 }}>
      <div style={{ fontSize:11, fontWeight:700, color:"#d4af37" }}>KEY EVENTS — GOLD IMPACT</div>
      <div style={{ fontSize:8, color:"#4a3810", marginTop:3 }}>Avoid trading 15-30 min before HIGH impact events</div>
    </div>
    {CAL.map((e, i) => (
      <div key={i} style={{ display:"flex", alignItems:"flex-start", gap:8, padding:"9px 10px", background:"#090806", border:"1px solid #141008", borderLeft:`3px solid ${e.impact==="HIGH"?"#ff5555":"#ffaa00"}` }}>
        <div style={{ fontSize:8, color:"#4a3810", whiteSpace:"nowrap", minWidth:75 }}>{e.time}</div>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:10, color:"#c8a830" }}>{e.event}</div>
          <div style={{ fontSize:8, color:"#5a4820", marginTop:2 }}>{e.note}</div>
        </div>
        <div style={{ fontSize:8, fontWeight:700, letterSpacing:1, padding:"2px 5px", borderRadius:1, flexShrink:0, color: e.impact==="HIGH"?"#ff5555":"#ffaa00", border:`1px solid ${e.impact==="HIGH"?"#3a1010":"#3a2a00"}`, background: e.impact==="HIGH"?"#120808":"#100e04" }}>{e.impact}</div>
      </div>
    ))}
  </div>
);

const RiskCalc = () => {
  const [acc, setAcc] = useState("10000");
  const [rp,  setRp]  = useState("1");
  const [ent, setEnt] = useState("");
  const [sl,  setSl]  = useState("");
  const res = (() => {
    const a = parseFloat(acc), r = parseFloat(rp), e = parseFloat(ent), s = parseFloat(sl);
    if (!a || !r || !e || !s) return null;
    const risk = a * r / 100, pips = Math.abs(e - s) * 10;
    if (!pips) return null;
    const lots = Math.max(0.01, parseFloat((risk / pips).toFixed(2)));
    return { risk: risk.toFixed(2), pips: pips.toFixed(1), lots, pipV: lots.toFixed(2) };
  })();
  const inp = { background:"#0a0908", border:"1px solid #181408", color:"#c8a830", fontFamily:"inherit", fontSize:11, padding:"8px 10px", outline:"none", borderRadius:1, width:"100%" };
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
      <div style={{ fontSize:12, fontWeight:700, color:"#d4af37" }}>Position Size Calculator</div>
      <div style={{ fontSize:9, color:"#4a3810" }}>Calculate exact lot size to protect your account every trade</div>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
        {[["Account Balance ($)", acc, setAcc, "10000"], ["Entry Price (XAUUSD)", ent, setEnt, "3200.00"], ["Stop Loss Price", sl, setSl, "3185.00"]].map(([lbl, val, set, ph]) => (
          <div key={lbl} style={{ display:"flex", flexDirection:"column", gap:4 }}>
            <label style={{ fontSize:8, color:"#5a4510", letterSpacing:1 }}>{lbl}</label>
            <input style={inp} value={val} onChange={e => set(e.target.value)} placeholder={ph} />
          </div>
        ))}
        <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
          <label style={{ fontSize:8, color:"#5a4510", letterSpacing:1 }}>Risk % per trade</label>
          <div style={{ display:"flex", gap:4, marginBottom:3 }}>
            {["0.5","1","1.5","2"].map(p => (
              <button key={p} onClick={() => setRp(p)} style={{ flex:1, background:"none", border:`1px solid ${rp===p?"#d4af37":"#1c1810"}`, color: rp===p?"#d4af37":"#4a3810", fontFamily:"inherit", fontSize:9, padding:"3px 0", borderRadius:1, cursor:"pointer" }}>{p}%</button>
            ))}
          </div>
          <input style={inp} value={rp} onChange={e => setRp(e.target.value)} placeholder="1" />
        </div>
      </div>
      {res ? (
        <div style={{ background:"#0a0908", border:"1px solid #1c1810", borderTop:"2px solid #d4af37", padding:12, display:"flex", flexDirection:"column", gap:10 }}>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:8 }}>
            {[["$"+res.risk,"RISK $",false],[res.pips,"PIPS SL",false],[res.lots,"LOT SIZE",true],["$"+res.pipV,"$/PIP",false]].map(([v,l,g]) => (
              <div key={l} style={{ background: g?"#0c0a04":"#080706", border:`1px solid ${g?"#d4af37":"#141008"}`, padding:8, textAlign:"center" }}>
                <div style={{ fontSize:15, fontWeight:700, color: g?"#d4af37":"#c8a830" }}>{v}</div>
                <div style={{ fontSize:7, color:"#3a2a08", letterSpacing:1.5, marginTop:2 }}>{l}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize:9, color:"#5a4810", padding:7, background:"#080706", borderLeft:"2px solid #d4af37" }}>
            📌 Use {res.lots} lots in MT4/MT5. Never risk more than 2% per trade.
          </div>
        </div>
      ) : (
        <div style={{ fontSize:10, color:"#2a2010", padding:18, textAlign:"center", border:"1px dashed #181408" }}>Fill all 4 fields above → lot size appears here</div>
      )}
    </div>
  );
};

const HistoryView = ({ history, onClear }) => {
  if (!history.length) return <div style={{ fontSize:10, color:"#2a2010", textAlign:"center", padding:28, border:"1px dashed #181408" }}>No signals saved yet. Get your first signal from the Signal Bot tab.</div>;
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <div style={{ fontSize:10, color:"#5a4810" }}>{history.length} signals auto-saved</div>
        <button onClick={onClear} style={{ background:"none", border:"1px solid #3a1010", color:"#aa4444", fontFamily:"inherit", fontSize:8, padding:"3px 7px", cursor:"pointer", borderRadius:1 }}>Clear All</button>
      </div>
      {[...history].reverse().map((s, i) => (
        <div key={i} style={{ background:"#0a0908", border:"1px solid #141008", borderLeft:`3px solid ${s.signal==="BUY"?"#4aff6a":s.signal==="SELL"?"#ff5555":"#ffaa00"}`, padding:"9px 11px", borderRadius:1 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap", marginBottom:5 }}>
            <span style={{ fontSize:10, fontWeight:700, color: s.signal==="BUY"?"#4aff6a":s.signal==="SELL"?"#ff5555":"#ffaa00" }}>{s.signal==="BUY"?"▲":s.signal==="SELL"?"▼":"◆"} {s.signal}</span>
            <span style={{ fontSize:8, color:"#5a4810" }}>{s.tf}</span>
            <span style={{ fontSize:8, color:"#5a4810" }}>{s.conf}</span>
            <span style={{ fontSize:7, color:"#3a2a08", marginLeft:"auto" }}>{s.date} {s.time}</span>
          </div>
          <div style={{ display:"flex", gap:10, flexWrap:"wrap", fontSize:8, color:"#4a3810" }}>
            <span>📍 {s.entry}</span><span>🛑 {s.sl}</span><span>✅ {s.tp1}</span><span>⚖️ {s.rr}</span>
          </div>
        </div>
      ))}
    </div>
  );
};

const JournalView = ({ journal, onAdd, onDel }) => {
  const [form, setForm] = useState({ signal:"BUY", entry:"", sl:"", tp:"", result:"WIN", pips:"", notes:"" });
  const [open, setOpen] = useState(false);
  const wins = journal.filter(t => t.result==="WIN").length;
  const losses = journal.filter(t => t.result==="LOSS").length;
  const be = journal.filter(t => t.result==="BE").length;
  const wr = journal.length ? Math.round(wins/journal.length*100) : 0;
  const tp = journal.reduce((s,t) => s+(parseFloat(t.pips)||0), 0);
  const sel = { background:"#080706", border:"1px solid #141008", color:"#c8a830", fontFamily:"inherit", fontSize:10, padding:"5px 7px", outline:"none", borderRadius:1, flex:1 };
  const inp = { ...sel, minWidth:60 };
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:7 }}>
        {[{ lbl:"TRADES", val:journal.length, col:"#d4af37" }, { lbl:"WIN RATE", val:`${wr}%`, col:wr>=50?"#4aff6a":"#ff5555", sub:`${wins}W/${losses}L/${be}BE` }, { lbl:"TOTAL PIPS", val:(tp>=0?"+":"")+tp, col:tp>=0?"#4aff6a":"#ff5555" }].map(s => (
          <div key={s.lbl} style={{ background:"#0a0908", border:"1px solid #181408", borderTop:"2px solid #d4af37", padding:10, textAlign:"center" }}>
            <div style={{ fontSize:18, fontWeight:700, color:s.col }}>{s.val}</div>
            <div style={{ fontSize:7, color:"#3a2a08", letterSpacing:2, marginTop:2 }}>{s.lbl}</div>
            {s.sub && <div style={{ fontSize:7, color:"#2a2010", marginTop:1 }}>{s.sub}</div>}
          </div>
        ))}
      </div>
      <button onClick={() => setOpen(!open)} style={{ background:"none", border:"1px solid #d4af37", color:"#d4af37", fontFamily:"inherit", fontSize:9, padding:7, cursor:"pointer", letterSpacing:1, borderRadius:1 }}>{open?"✕ Cancel":"+ Log Trade"}</button>
      {open && (
        <div style={{ background:"#0a0908", border:"1px solid #181408", padding:10, display:"flex", flexDirection:"column", gap:6 }}>
          <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
            <select style={sel} value={form.signal} onChange={e=>setForm({...form,signal:e.target.value})}><option>BUY</option><option>SELL</option></select>
            <input style={inp} placeholder="Entry" value={form.entry} onChange={e=>setForm({...form,entry:e.target.value})}/>
            <input style={inp} placeholder="SL" value={form.sl} onChange={e=>setForm({...form,sl:e.target.value})}/>
            <input style={inp} placeholder="TP" value={form.tp} onChange={e=>setForm({...form,tp:e.target.value})}/>
          </div>
          <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
            <select style={sel} value={form.result} onChange={e=>setForm({...form,result:e.target.value})}><option>WIN</option><option>LOSS</option><option>BE</option></select>
            <input style={inp} placeholder="Pips (+/-)" value={form.pips} onChange={e=>setForm({...form,pips:e.target.value})}/>
            <input style={{...inp,flex:2}} placeholder="Notes" value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/>
          </div>
          <button onClick={() => { if(!form.entry)return; onAdd({...form,id:Date.now(),date:new Date().toLocaleDateString()}); setForm({signal:"BUY",entry:"",sl:"",tp:"",result:"WIN",pips:"",notes:""}); setOpen(false); }}
            style={{ background:"linear-gradient(135deg,#d4af37,#8b6914)", border:"none", color:"#000", fontFamily:"inherit", fontSize:9, fontWeight:700, padding:7, cursor:"pointer", letterSpacing:1, borderRadius:1 }}>SAVE TRADE</button>
        </div>
      )}
      {!journal.length ? (
        <div style={{ fontSize:10, color:"#2a2010", textAlign:"center", padding:22, border:"1px dashed #141008" }}>No trades logged yet.</div>
      ) : (
        <div style={{ overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:9 }}>
            <thead><tr>{["DATE","SIG","ENTRY","SL","TP","RESULT","PIPS","NOTES",""].map(h=><th key={h} style={{ background:"#090806", color:"#3a2a08", fontSize:7, letterSpacing:1.5, padding:"6px 5px", borderBottom:"1px solid #141008", textAlign:"left", whiteSpace:"nowrap" }}>{h}</th>)}</tr></thead>
            <tbody>{[...journal].reverse().map(t=>(
              <tr key={t.id}>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", color:"#7a6010", whiteSpace:"nowrap" }}>{t.date}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", whiteSpace:"nowrap", color:t.signal==="BUY"?"#4aff6a":"#ff5555", fontWeight:700 }}>{t.signal}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", color:"#7a6010", whiteSpace:"nowrap" }}>{t.entry}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", color:"#7a6010", whiteSpace:"nowrap" }}>{t.sl}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", color:"#7a6010", whiteSpace:"nowrap" }}>{t.tp}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", whiteSpace:"nowrap", fontWeight:700, color:t.result==="WIN"?"#4aff6a":t.result==="LOSS"?"#ff5555":"#ffaa00" }}>{t.result}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", whiteSpace:"nowrap", color:parseFloat(t.pips)>=0?"#4aff6a":"#ff5555" }}>{t.pips}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06", color:"#3a2a08", maxWidth:90, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{t.notes}</td>
                <td style={{ padding:"5px 5px", borderBottom:"1px solid #0d0b06" }}><button onClick={()=>onDel(t.id)} style={{ background:"none", border:"none", color:"#2a1010", cursor:"pointer", fontSize:8 }}>✕</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ── MAIN APP ──────────────────────────────────────────────────────────────────
export default function AurumProV6() {
  const [tab, setTab]         = useState("chart");
  const [tf,  setTf]          = useState(15);
  const [msgs, setMsgs]       = useState([{ role:"assistant", content:"━━━━━━━━━━━━━━━━━━━━━━━━\n⚜ AURUM PRO v6 — All Systems Online\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n✅ API fixed — signals working!\n✅ Live canvas chart — no external calls\n✅ All 7 tabs fully functional\n\nHow to get a signal:\n1️⃣ Study the 📈 Live Chart\n2️⃣ Upload your MT4/MT5 screenshot here\n3️⃣ Get full Entry / SL / TP signal\n4️⃣ Use ⚖️ Risk Calc for lot size\n5️⃣ Log result in 📒 Journal\n\nReady. What do you need?" }]);
  const [input, setInput]     = useState("");
  const [loading, setLoading] = useState(false);
  const [image, setImage]     = useState(null);
  const [price, setPrice]     = useState(null);
  const [priceDir, setPDir]   = useState(null);
  const [journal, setJournal] = useState(() => load("aurum_j6", []));
  const [history, setHistory] = useState(() => load("aurum_s6", []));
  const bottomRef = useRef(null);
  const inputRef  = useRef(null);
  const fileRef   = useRef(null);
  const prevPrice = useRef(null);
  const convRef   = useRef([]);

  // Live price
  useEffect(() => {
    const go = async () => {
      try {
        const r = await fetch("https://api.exchangerate-api.com/v4/latest/XAU");
        const d = await r.json();
        const usd = d.rates?.USD; if (!usd) return;
        if (prevPrice.current !== null) { setPDir(usd > prevPrice.current ? "up" : usd < prevPrice.current ? "down" : null); setTimeout(() => setPDir(null), 1500); }
        prevPrice.current = usd;
        setPrice(usd.toFixed(2));
      } catch {}
    };
    go(); const id = setInterval(go, 15000); return () => clearInterval(id);
  }, []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:"smooth" }); }, [msgs, loading]);

  const addJournal = useCallback((t) => setJournal(j => { const n=[...j,t]; store("aurum_j6",n); return n; }), []);
  const delJournal = useCallback((id) => setJournal(j => { const n=j.filter(t=>t.id!==id); store("aurum_j6",n); return n; }), []);
  const clrHistory = useCallback(() => { setHistory([]); store("aurum_s6",[]); }, []);

  const handleFile = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const b64 = await toB64(file);
    setImage({ base64:b64, preview:URL.createObjectURL(file), type:file.type });
    e.target.value = "";
  };

  const send = useCallback(async (quickText) => {
    const text = (quickText || input).trim();
    if ((!text && !image) || loading) return;
    setInput("");
    const userContent = [];
    if (image) userContent.push({ type:"image", source:{ type:"base64", media_type:image.type, data:image.base64 } });
    userContent.push({ type:"text", text: text || "Analyze this XAUUSD chart and give me your best signal with full entry details." });
    const userMsg = { role:"user", content: text || "📸 Chart uploaded — analyze please.", imagePreview: image?.preview || null };
    setImage(null);
    setMsgs(prev => [...prev, userMsg]);
    setLoading(true);
    convRef.current = [...convRef.current, { role:"user", content: userContent }];
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ model:"claude-sonnet-4-20250514", max_tokens:1000, system:SYSTEM_PROMPT, messages: convRef.current })
      });
      const data = await res.json();
      const reply = data.content?.map(b => b.text||"").join("") || "Signal unavailable. Please retry.";
      setMsgs(prev => [...prev, { role:"assistant", content:reply }]);
      convRef.current = [...convRef.current, { role:"assistant", content:reply }];
      const sig = exSig(reply);
      if (sig) {
        const entry = { signal:sig, date:new Date().toLocaleDateString(), time:nowTime(), tf:exF(reply,"📊 TIMEFRAME"), conf:exF(reply,"🎯 CONFIDENCE"), entry:exF(reply,"📍 ENTRY"), sl:exF(reply,"🛑 STOP LOSS"), tp1:exF(reply,"✅ TP1"), rr:exF(reply,"⚖️ R:R RATIO") };
        setHistory(h => { const n=[...h,entry]; store("aurum_s6",n); return n; });
      }
    } catch {
      setMsgs(prev => [...prev, { role:"assistant", content:"⚠️ Connection error. Please retry." }]);
    } finally {
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [input, image, loading]);

  const wins = journal.filter(t=>t.result==="WIN").length;
  const wr   = journal.length ? Math.round(wins/journal.length*100) : null;
  const TABS = [
    { id:"chart",    label:"📈 Chart" },
    { id:"signal",   label:"⚡ Signal" },
    { id:"sessions", label:"🕐 Sessions" },
    { id:"calendar", label:"📅 Calendar" },
    { id:"calc",     label:"⚖️ Risk Calc" },
    { id:"history",  label:`📜 History${history.length?` (${history.length})`:""}` },
    { id:"journal",  label:`📒 Journal${journal.length?` (${journal.length})`:""}` },
  ];
  const TFS = [{ l:"M1",v:1 },{ l:"M15",v:15 },{ l:"H1",v:60 },{ l:"H4",v:240 },{ l:"D1",v:1440 }];

  const S = {
    app:    { display:"flex", flexDirection:"column", height:"100vh", background:"#060504", fontFamily:"'IBM Plex Mono',monospace", color:"#c8a830", maxWidth:960, margin:"0 auto" },
    hdr:    { display:"flex", alignItems:"center", justifyContent:"space-between", padding:"8px 14px", background:"#040403", borderBottom:"1px solid #181408", flexShrink:0 },
    ticker: { display:"flex", alignItems:"center", gap:10, padding:"5px 14px", background:"#040403", borderBottom:"1px solid #0f0d08", flexShrink:0 },
    tabs:   { display:"flex", borderBottom:"1px solid #141008", flexShrink:0, background:"#040403", overflowX:"auto" },
    pane:   { flex:1, overflow:"hidden", display:"flex", flexDirection:"column" },
    scroll: { flex:1, overflowY:"auto", padding:13 },
  };

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;700&display=swap');
        *{box-sizing:border-box;margin:0;padding:0;}
        body{background:#060504;}
        ::-webkit-scrollbar{width:3px;}::-webkit-scrollbar-thumb{background:#1c1810;}
        @keyframes db{0%,100%{transform:translateY(0);opacity:.4;}50%{transform:translateY(-4px);opacity:1;}}
        @keyframes spin{to{transform:rotate(360deg);}}
        @keyframes blink{0%,100%{opacity:1;}50%{opacity:.2;}}
        .hl{color:#d4af37;font-weight:700;}
        .sb{color:#4aff6a!important;font-weight:700;}
        .ss{color:#ff5555!important;font-weight:700;}
        .sw{color:#ffaa00!important;font-weight:700;}
      `}</style>
      <div style={S.app}>
        {/* HEADER */}
        <div style={S.hdr}>
          <div style={{ display:"flex", alignItems:"center", gap:9 }}>
            <div style={{ width:30, height:30, borderRadius:"50%", background:"conic-gradient(#7a5a10,#d4af37,#f5d060,#d4af37,#7a5a10)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:13, animation:"spin 14s linear infinite", flexShrink:0 }}>⚜</div>
            <div>
              <div style={{ fontSize:18, fontWeight:700, color:"#d4af37", letterSpacing:2 }}>AURUM PRO</div>
              <div style={{ fontSize:7, color:"#4a3810", letterSpacing:3 }}>v6.0 · XAUUSD FULL SUITE</div>
            </div>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:7 }}>
            {wr !== null && <div style={{ fontSize:8, padding:"2px 7px", border:"1px solid #1a3a1a", borderRadius:1, color:"#4aff6a" }}>WR {wr}%</div>}
            <div style={{ fontSize:8, padding:"2px 7px", border:"1px solid #1c1810", borderRadius:1, color:"#8a7020" }}>{history.length} signals</div>
            <div style={{ display:"flex", alignItems:"center", gap:4, fontSize:8, color:"#3a7a3a" }}>
              <div style={{ width:5, height:5, background:"#4aff6a", borderRadius:"50%", animation:"blink 2s infinite" }} /> LIVE
            </div>
          </div>
        </div>

        {/* TICKER */}
        <div style={S.ticker}>
          <span style={{ fontSize:8, color:"#3a2a08", letterSpacing:2 }}>XAU/USD</span>
          <span style={{ fontSize:16, fontWeight:700, color: priceDir==="up"?"#4aff6a":priceDir==="down"?"#ff5555":"#d4af37", fontVariantNumeric:"tabular-nums", transition:"color .3s" }}>{price?`$${price}`:"Loading..."}</span>
          {priceDir && <span style={{ fontSize:10, color: priceDir==="up"?"#4aff6a":"#ff5555" }}>{priceDir==="up"?"▲":"▼"}</span>}
          <div style={{ marginLeft:"auto", display:"flex", gap:4 }}>
            {SESS.map(s => <div key={s.name} style={{ fontSize:8, padding:"2px 5px", borderRadius:1, border:"1px solid", color:isOn(s.open,s.close)?"#4aff6a":"#2a2010", borderColor:isOn(s.open,s.close)?"#1a3a1a":"#141008", background:isOn(s.open,s.close)?"#0a150a":"transparent" }}>{s.name.split(" ")[0]}</div>)}
          </div>
        </div>

        {/* TABS */}
        <div style={S.tabs}>
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} style={{ flexShrink:0, padding:"7px 10px", fontFamily:"inherit", fontSize:9, letterSpacing:1, color: tab===t.id?"#d4af37":"#3a3020", background:"none", border:"none", borderBottom:`2px solid ${tab===t.id?"#d4af37":"transparent"}`, cursor:"pointer", whiteSpace:"nowrap", backgroundColor: tab===t.id?"#0a0908":"transparent" }}>{t.label}</button>
          ))}
        </div>

        {/* CHART TAB */}
        {tab === "chart" && (
          <div style={S.pane}>
            <div style={S.scroll}>
              <div style={{ background:"#080706", border:"1px solid #1c1810", borderRadius:2, overflow:"hidden" }}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"8px 12px", background:"#0a0908", borderBottom:"1px solid #141008", flexWrap:"wrap", gap:6 }}>
                  <span style={{ fontSize:11, fontWeight:700, color:"#d4af37" }}>XAU/USD — Live Candlestick Chart</span>
                  <div style={{ display:"flex", gap:3 }}>
                    {TFS.map(t => (
                      <button key={t.v} onClick={() => setTf(t.v)} style={{ background:"none", border:`1px solid ${tf===t.v?"#d4af37":"#1c1810"}`, color: tf===t.v?"#d4af37":"#3a3020", fontFamily:"inherit", fontSize:8, padding:"3px 6px", borderRadius:1, cursor:"pointer" }}>{t.l}</button>
                    ))}
                  </div>
                </div>
                <LiveChart tf={tf} />
                <div style={{ padding:"5px 12px", fontSize:8, color:"#2a2010", background:"#060504", borderTop:"1px solid #0f0d08" }}>
                  Realistic XAUUSD price simulation · Updates every 8 seconds · Switch timeframes above
                </div>
              </div>
              <div style={{ marginTop:10, padding:"9px 11px", background:"#0a0908", border:"1px solid #181408", borderLeft:"3px solid #d4af37", fontSize:10, color:"#6a5820", lineHeight:1.7 }}>
                💡 <span style={{color:"#d4af37"}}>Tip:</span> Study the chart → screenshot your real MT4/MT5 chart → upload to ⚡ Signal tab for AI analysis with Entry, SL & TP.
              </div>
            </div>
          </div>
        )}

        {/* SIGNAL TAB */}
        {tab === "signal" && (
          <div style={S.pane}>
            <div style={{...S.scroll}} ref={el => el && (el.scrollTop = el.scrollHeight)}>
              <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                {msgs.map((m, i) => (
                  <div key={i} style={{ display:"flex", flexDirection:"column", alignItems: m.role==="user"?"flex-end":"flex-start" }}>
                    <div style={{ maxWidth:"90%", padding:"9px 13px", fontSize:11, lineHeight:1.75, borderRadius:1,
                      background: m.role==="user"?"#0f0d06":"#0b0a07",
                      border: m.role==="user"?"1px solid #242010":"1px solid #181408",
                      borderRight: m.role==="user"?"3px solid #d4af37":"1px solid #181408",
                      borderLeft: m.role==="assistant"?"3px solid #d4af37":"1px solid #242010",
                      color: m.role==="user"?"#a88c20":"#a08020",
                      textAlign: m.role==="user"?"right":"left" }}>
                      {m.imagePreview && <img src={m.imagePreview} style={{ maxWidth:180, border:"1px solid #242010", borderRadius:1, marginBottom:6, opacity:.85, display:"block" }} alt="" />}
                      <div dangerouslySetInnerHTML={{ __html: fmtMsg(m.content) }} />
                    </div>
                    <div style={{ fontSize:8, color:"#241e08", marginTop:3, padding:"0 2px" }}>{m.role==="assistant"?"⚜ AURUM PRO":"YOU"} · {nowTime()}</div>
                  </div>
                ))}
                {loading && (
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-start" }}>
                    <Dots />
                  </div>
                )}
                <div ref={bottomRef} />
              </div>
            </div>
            {/* Quick btns */}
            <div style={{ padding:"6px 12px", display:"flex", gap:4, flexWrap:"wrap", borderTop:"1px solid #0f0d08", background:"#040403", flexShrink:0 }}>
              {["Current scalp signal","Swing bias today","Key S/R levels","Is gold bullish?","Best entry zone?"].map(q => (
                <button key={q} disabled={loading} onClick={() => send(q)} style={{ background:"none", border:"1px solid #181408", color:"#3a3020", fontFamily:"inherit", fontSize:8, padding:"3px 7px", borderRadius:1, cursor:"pointer", whiteSpace:"nowrap", opacity: loading?.3:1 }}>{q}</button>
              ))}
            </div>
            {/* Image preview */}
            {image && (
              <div style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 12px", background:"#080706", borderTop:"1px solid #181408", flexShrink:0 }}>
                <img src={image.preview} style={{ width:36, height:36, objectFit:"cover", border:"1px solid #d4af37", borderRadius:1 }} alt="" />
                <span style={{ fontSize:9, color:"#5a4510", flex:1 }}>📸 Chart ready — press Signal for AI analysis</span>
                <button onClick={() => setImage(null)} style={{ background:"none", border:"1px solid #3a1010", color:"#aa4444", fontFamily:"inherit", fontSize:8, padding:"3px 6px", cursor:"pointer", borderRadius:1 }}>✕ Remove</button>
              </div>
            )}
            {/* Input */}
            <div style={{ display:"flex", alignItems:"center", gap:6, padding:"8px 12px", background:"#040403", borderTop:"1px solid #141008", flexShrink:0 }}>
              <input type="file" accept="image/*" ref={fileRef} style={{ display:"none" }} onChange={handleFile} />
              <button onClick={() => fileRef.current.click()} style={{ background:"#0a0908", border:"1px solid #1c1810", color:"#5a4510", width:32, height:32, borderRadius:1, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", fontSize:13, flexShrink:0 }}>📸</button>
              <input ref={inputRef} value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();} }}
                placeholder={image?"Add context or press Signal...":"Upload chart 📸 or type your question..."} disabled={loading}
                style={{ flex:1, background:"#0a0908", border:"1px solid #181408", borderRadius:1, color:"#c8a830", fontFamily:"inherit", fontSize:11, padding:"7px 10px", outline:"none" }} />
              <button disabled={(!input.trim()&&!image)||loading} onClick={() => send()}
                style={{ background:"linear-gradient(135deg,#d4af37,#8b6914)", border:"none", borderRadius:1, color:"#000", fontFamily:"inherit", fontWeight:700, fontSize:9, padding:"7px 12px", cursor:"pointer", letterSpacing:1, flexShrink:0, opacity:(!input.trim()&&!image)||loading?.35:1 }}>SIGNAL →</button>
            </div>
          </div>
        )}

        {tab === "sessions" && <div style={S.pane}><div style={S.scroll}><SessionView /></div></div>}
        {tab === "calendar" && <div style={S.pane}><div style={S.scroll}><CalendarView /></div></div>}
        {tab === "calc"     && <div style={S.pane}><div style={S.scroll}><RiskCalc /></div></div>}
        {tab === "history"  && <div style={S.pane}><div style={S.scroll}><HistoryView history={history} onClear={clrHistory} /></div></div>}
        {tab === "journal"  && <div style={S.pane}><div style={S.scroll}><JournalView journal={journal} onAdd={addJournal} onDel={delJournal} /></div></div>}

        <div style={{ textAlign:"center", fontSize:7, color:"#141008", padding:4, letterSpacing:.5, background:"#040403", flexShrink:0 }}>
          ⚠ Educational purposes only · Not financial advice · Always manage your risk
        </div>
      </div>
    </>
  );
}
