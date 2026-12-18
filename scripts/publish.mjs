#!/usr/bin/env node
// 旬巡「今週の旬」を Instagram と LINE に出すスクリプト。
//
// 使い方:
//   node scripts/publish.mjs <日付> --check     投稿しないで確かめる（既定）
//   node scripts/publish.mjs <日付> --approve   本人のOKを記録する（原稿の指紋を残す）
//   node scripts/publish.mjs <日付> --publish   OKした原稿のときだけ出す
//   追加で --only=instagram か --only=line を付けると、片方だけ扱う
//
// アクセストークンは、実行環境の秘密の保管場所から通信に自動で付く。
// このスクリプトはトークンを読まない・書かない・表示しない。
// 安全の決まり（成長計画 6章）:
//   - 本人のOKと原稿の指紋が一致し、まだ出していない経路だけ出す
//   - 予定の時刻の10分前より早い・3時間より遅いときは出さない
//   - 送れたか分からないときは、送り直さない（状態を unknown にして止まる）

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = "https://raw.githubusercontent.com/yr42nvhrcw-sys/shunjun-sns/main/";
const IG_USERNAME = "shunjun_market";
const GRAPH = "https://graph.facebook.com";
const LINE = "https://api.line.me";

const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function curl(args, input) {
  try {
    const out = execFileSync("curl", ["-sS", "-m", "60", "-w", "\n%{http_code}", ...args], {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const i = out.lastIndexOf("\n");
    const code = Number(out.slice(i + 1));
    const text = out.slice(0, i);
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 200) }; }
    return { ok: code >= 200 && code < 300, code, body };
  } catch (e) {
    return { ok: false, code: 0, body: { raw: String(e.message).slice(0, 200) }, network: true };
  }
}

function errText(r) {
  const e = r.body && r.body.error;
  if (e && typeof e === "object") return `${r.code} ${e.code ?? ""} ${e.message ?? ""}`.trim();
  if (r.body && r.body.message) return `${r.code} ${r.body.message}`;
  return `${r.code} ${r.body && r.body.raw ? r.body.raw : ""}`.trim();
}

const [date, ...flags] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
  say("使い方: node scripts/publish.mjs 2026-12-19 [--check|--approve|--publish] [--only=instagram|line]");
  process.exit(2);
}
const mode = flags.includes("--publish") ? "publish" : flags.includes("--approve") ? "approve" : "check";
const only = (flags.find((f) => f.startsWith("--only=")) || "").split("=")[1] || "";
const want = (ch) => !only || only === ch;

const dir = join(ROOT, "posts", date);
const postPath = join(dir, "post.json");
if (!existsSync(postPath)) { say(`× ${date} の post.json がありません`); process.exit(1); }
const post = JSON.parse(readFileSync(postPath, "utf8"));
const caption = readFileSync(join(dir, "instagram.txt"), "utf8").trim();
const lineText = readFileSync(join(dir, "line.txt"), "utf8").trim();

function fingerprint() {
  const h = createHash("sha256");
  h.update(caption).update("\0").update(lineText).update("\0");
  h.update(JSON.stringify({ images: post.images, lineImages: post.line.images, publishAt: post.publishAt }));
  for (const p of post.images) h.update(readFileSync(join(ROOT, p)));
  return h.digest("hex");
}
const hash = fingerprint();
const save = () => writeFileSync(postPath, JSON.stringify(post, null, 2) + "\n");

function updateLog(text) {
  const logPath = join(ROOT, "log.json");
  const log = JSON.parse(readFileSync(logPath, "utf8"));
  const entry = log.posts.find((p) => p.date === date);
  if (entry) { entry.status = text; writeFileSync(logPath, JSON.stringify(log, null, 2) + "\n"); }
}

say(`■ ${date} の「今週の旬」（${mode === "publish" ? "本番" : mode === "approve" ? "OKの記録" : "確認だけ"}）`);
say(`原稿の指紋: ${hash.slice(0, 12)}`);

if (mode === "approve") {
  post.approved = true;
  post.approvedHash = hash;
  post.approvedAt = new Date().toISOString();
  for (const ch of ["instagram", "line"]) if (want(ch) && post[ch].status === "draft") post[ch].status = "approved";
  save();
  say("○ 本人のOKを記録しました。原稿を変えたら、もう一度OKが要ります");
  process.exit(0);
}

let problems = 0;
const bad = (m) => { problems++; say(`× ${m}`); };
const good = (m) => say(`○ ${m}`);

// 1. 原稿
if ([...caption].length > 2200) bad(`Instagramの文が長すぎます（${[...caption].length}字。上限2,200字）`);
else good(`Instagramの文 ${[...caption].length}字`);
const tags = caption.match(/#[^\s#]+/g) || [];
if (tags.length > 30) bad(`ハッシュタグが多すぎます（${tags.length}個。上限30個）`);
if ([...lineText].length > 5000) bad(`LINEの文が長すぎます（${[...lineText].length}字）`);
else good(`LINEの文 ${[...lineText].length}字`);
if (!caption.includes("AI生成") || !lineText) bad("AI生成の注記か、LINEの文がありません");

// 2. 画像（公開の置き場から、手元と同じものが読めるか）
for (const p of post.images) {
  const local = readFileSync(join(ROOT, p)).length;
  let info = "";
  try {
    info = execFileSync("curl", ["-sS", "-m", "60", "-I", "-o", "/dev/null", "-w", "%{http_code} %{content_type} %header{content-length}", RAW + p], { encoding: "utf8" }).trim();
  } catch (e) { info = "0"; }
  const [code, type, len] = info.split(" ");
  if (code !== "200" || type !== "image/jpeg") bad(`画像 ${p} が公開の置き場から読めません（${code} ${type || ""}）`);
  else if (Number(len) !== local) bad(`画像 ${p} が手元と置き場で違います（push を確かめる）`);
  else good(`画像 ${p}（JPEG ${Math.round(local / 1024)}KB）`);
}

// 3. 本番の条件
if (mode === "publish") {
  if (!post.approved || post.approvedHash !== hash) bad("本人のOKがないか、OKの後に原稿が変わっています");
  const at = Date.parse(post.publishAt);
  const now = Date.now();
  if (now < at - 10 * 60e3) bad(`予定の時刻（${post.publishAt}）より早すぎます`);
  if (now > at + 3 * 3600e3) bad(`予定の時刻（${post.publishAt}）から3時間以上たっています`);
}
if (problems) { say(`止めました（問題 ${problems}件）`); process.exit(1); }

// 4. Instagram
async function instagram() {
  const st = post.instagram.status;
  if (mode === "publish" && st !== "approved") { say(`- Instagram：状態が ${st} なので出しません`); return st === "published"; }
  const acc = curl([`${GRAPH}/me/assigned_instagram_accounts?fields=id,username`]);
  const ig = acc.ok && (acc.body.data || []).find((a) => a.username === IG_USERNAME);
  if (!ig) { bad(`Instagram：${IG_USERNAME} が見つかりません（${errText(acc)}）`); return false; }
  const lim = curl([`${GRAPH}/${ig.id}/content_publishing_limit?fields=quota_usage,config`]);
  const q = lim.ok && lim.body.data && lim.body.data[0];
  if (!q || q.quota_usage >= q.config.quota_total) { bad(`Instagram：投稿の枠が足りないか、確かめられません（${errText(lim)}）`); return false; }
  good(`Instagram：${IG_USERNAME}、24時間の枠 ${q.quota_usage}/${q.config.quota_total}`);

  const children = [];
  for (const p of post.images) {
    const r = curl(["-X", "POST", `${GRAPH}/${ig.id}/media`, "--data-urlencode", `image_url=${RAW}${p}`, "--data-urlencode", "is_carousel_item=true"]);
    if (!r.ok || !r.body.id) { bad(`Instagram：画像 ${p} の準備に失敗（${errText(r)}）`); return false; }
    children.push(r.body.id);
  }
  const capFile = join(dir, "instagram.txt");
  const c = curl(["-X", "POST", `${GRAPH}/${ig.id}/media`, "--data-urlencode", "media_type=CAROUSEL", "--data-urlencode", `children=${children.join(",")}`, "--data-urlencode", `caption@${capFile}`]);
  if (!c.ok || !c.body.id) { bad(`Instagram：投稿の準備に失敗（${errText(c)}）`); return false; }
  let status = "";
  for (let i = 0; i < 10; i++) {
    const s = curl([`${GRAPH}/${c.body.id}?fields=status_code`]);
    status = s.ok ? s.body.status_code : `?${s.code}`;
    if (status === "FINISHED" || status === "ERROR" || status === "EXPIRED") break;
    await sleep(30e3);
  }
  if (status !== "FINISHED") { bad(`Instagram：準備が終わりません（${status}）`); return false; }
  good("Instagram：画像2枚と文の準備ができました（まだ公開していません）");
  if (mode !== "publish") return true;

  post.instagram.status = "sending";
  post.instagram.at = new Date().toISOString();
  save();
  const pub = curl(["-X", "POST", `${GRAPH}/${ig.id}/media_publish`, "--data-urlencode", `creation_id=${c.body.id}`]);
  if (!pub.ok || !pub.body.id) {
    post.instagram.status = "unknown";
    post.instagram.error = errText(pub);
    save();
    bad(`Instagram：公開できたか分かりません（${errText(pub)}）。送り直さず、本人が画面で確かめる`);
    return false;
  }
  const link = curl([`${GRAPH}/${pub.body.id}?fields=permalink`]);
  post.instagram.status = "published";
  post.instagram.permalink = link.ok ? link.body.permalink : "";
  save();
  good(`Instagram：公開しました ${post.instagram.permalink || ""}`);
  return true;
}

// 5. LINE
async function line() {
  const st = post.line.status;
  if (mode === "publish" && st !== "approved") { say(`- LINE：状態が ${st} なので出しません`); return st === "published"; }
  const messages = [{ type: "text", text: lineText }];
  for (const p of post.line.images) messages.push({ type: "image", originalContentUrl: RAW + p, previewImageUrl: RAW + p });
  const body = JSON.stringify({ messages });
  const v = curl(["-X", "POST", `${LINE}/v2/bot/message/validate/broadcast`, "-H", "Content-Type: application/json", "--data-binary", "@-"], body);
  if (!v.ok) { bad(`LINE：配信の形が受け付けられません（${errText(v)}）`); return false; }
  const quota = curl([`${LINE}/v2/bot/message/quota`]);
  const used = curl([`${LINE}/v2/bot/message/quota/consumption`]);
  if (!quota.ok || !used.ok) { bad(`LINE：配信の枠を確かめられません`); return false; }
  const left = quota.body.type === "limited" ? quota.body.value - used.body.totalUsage : Infinity;
  const y = new Date(Date.now() + 9 * 3600e3 - 86400e3).toISOString().slice(0, 10).replace(/-/g, "");
  const ins = curl([`${LINE}/v2/bot/insight/followers?date=${y}`]);
  const reach = ins.ok && ins.body.status === "ready" ? ins.body.targetedReaches : null;
  const need = reach ?? 50;
  if (left < need) { bad(`LINE：今月の残り ${left}通では足りません（必要 ${reach ?? "不明のため50"}通）`); return false; }
  good(`LINE：配信の形OK、今月の残り ${left}通、届く友だち ${reach ?? "（統計がまだないため不明）"}`);
  if (mode !== "publish") return true;

  post.line.status = "sending";
  post.line.at = new Date().toISOString();
  save();
  const b = curl(["-X", "POST", `${LINE}/v2/bot/message/broadcast`, "-H", "Content-Type: application/json", "-H", `X-Line-Retry-Key: ${randomUUID()}`, "--data-binary", "@-"], body);
  if (!b.ok) {
    post.line.status = "unknown";
    post.line.error = errText(b);
    save();
    bad(`LINE：配信できたか分かりません（${errText(b)}）。送り直さず、本人が画面で確かめる`);
    return false;
  }
  post.line.status = "published";
  save();
  good("LINE：友だちに配信しました");
  return true;
}

const results = [];
if (want("instagram")) results.push(["Instagram", await instagram()]);
if (want("line")) results.push(["LINE", await line()]);

if (mode === "publish") {
  const s = `Instagram: ${post.instagram.status} / LINE: ${post.line.status}`;
  updateLog(s);
  say(`記録: ${s}`);
}
const allOk = results.every(([, ok]) => ok) && problems === 0;
say(allOk ? "■ 終わりました（問題なし）" : `■ 終わりました（問題 ${problems}件）`);
process.exit(allOk ? 0 : 1);
