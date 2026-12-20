'use strict';
/**
 * 各音乐平台歌曲评论。
 * 原则：听哪个平台的歌，就取哪个平台的评论；不做跨平台串数据。
 * 支持：网易云(wy) / QQ音乐(tx)；酷我(kw)、酷狗(kg) 官方评论接口已失效，
 *      返回明确的不可用说明与对应歌曲页链接，由前端展示降级卡片。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const PLATFORM = {
  wy: { name: '网易云音乐', color: '#e8552d' },
  tx: { name: 'QQ音乐', color: '#31c27c' },
  qq: { name: 'QQ音乐', color: '#31c27c' },
  kw: { name: '酷我音乐', color: '#ffb400' },
  kg: { name: '酷狗音乐', color: '#2f8cff' },
  kugou: { name: '酷狗音乐', color: '#2f8cff' }
};

async function jfetch(url, headers = {}, timeout = 11000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text();
  try { return JSON.parse(t); } catch { throw new Error('返回不是 JSON'); }
}

function txt(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
function ts(v) {
  const n = Number(v) || 0;
  if (!n) return '';
  if (n < 1e11) return '';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '';
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ---------------- 网易云 ---------------- */
async function wyComments(id, page, limit) {
  const url = `https://music.163.com/api/v1/resource/comments/R_SO_4_${encodeURIComponent(id)}?limit=${limit}&offset=${(page - 1) * limit}`;
  const j = await jfetch(url, { Referer: 'https://music.163.com/', Accept: 'application/json' });
  if (j && j.code && j.code !== 200 && !j.hotComments) throw new Error('网易云返回 code=' + j.code);
  const map = c => ({
    user: txt(c.user?.nickname) || '网易云用户',
    avatar: String(c.user?.avatarUrl || ''),
    content: txt(c.content),
    time: ts(c.time),
    liked: Number(c.likedCount) || 0,
    reply: Number(c.replyCount) || 0
  });
  return {
    total: Number(j.total) || 0,
    hot: page === 1 ? (j.hotComments || []).map(map).filter(x => x.content) : [],
    list: (j.comments || []).map(map).filter(x => x.content),
    url: `https://music.163.com/#/song?id=${encodeURIComponent(id)}`
  };
}

/* ---------------- 酷我（lx-music 上游新版 ncomment 接口） ---------------- */
const KW_DALVIK = 'Dalvik/2.1.0 (Linux; U; Android 9;)';
const kwMap = c => ({
  user: txt(c.u_name) || '酷我用户',
  avatar: String(c.u_pic || ''),
  content: txt(c.msg),
  time: ts((Number(c.time) || 0) * 1000),
  liked: Number(c.like_num) || 0,
  reply: Number(c.child_comment_count) || (Array.isArray(c.child_comments) ? c.child_comments.length : 0)
});
async function kwComments(id, page, limit) {
  const start = (page - 1) * limit;
  const q = `f=web&aapiver=1&prod=kwplayer_ar_10.5.2.0&digest=15&sid=${encodeURIComponent(id)}&start=${start}&msgflag=1&count=${limit}&newver=3&uid=0`;
  const H = { 'User-Agent': KW_DALVIK };
  const [latest, hot] = await Promise.all([
    jfetch(`https://ncomment.kuwo.cn/com.s?${q}&type=get_comment`, H).catch(() => null),
    page === 1 ? jfetch(`https://ncomment.kuwo.cn/com.s?${q}&type=get_rec_comment`, H).catch(() => null) : Promise.resolve(null)
  ]);
  if (!latest || String(latest.code) !== '200') {
    // 回退旧版 comment.kuwo.cn 协议
    const oldQ = `type=get_comment&uid=0&digest=15&sid=${encodeURIComponent(id)}&page=${page}&rows=${limit}&f=web&prod=MUSIC_8.7.7.0_BCS37&devid=28556413`;
    const [o1, o2] = await Promise.all([
      jfetch(`http://comment.kuwo.cn/com.s?${oldQ}`, H).catch(() => null),
      page === 1 ? jfetch(`http://comment.kuwo.cn/com.s?${oldQ.replace('type=get_comment', 'type=get_rec_comment')}`, H).catch(() => null) : Promise.resolve(null)
    ]);
    if (o1 && o1.result === 'ok') {
      return {
        total: Number(o1.total) || 0,
        hot: (o2?.rows || []).map(kwMap).filter(x => x.content),
        list: (o1.rows || []).map(kwMap).filter(x => x.content),
        url: `https://www.kuwo.cn/play_detail/${encodeURIComponent(id)}`
      };
    }
    throw new Error('酷我评论接口返回异常');
  }
  return {
    total: Number(latest.comments_counts) || Number(hot?.comments_counts) || 0,
    hot: (hot?.hot_comments || []).map(kwMap).filter(x => x.content),
    list: (latest.comments || []).map(kwMap).filter(x => x.content),
    url: `https://www.kuwo.cn/play_detail/${encodeURIComponent(id)}`
  };
}

/* ---------------- 酷狗（可选自建 KuGouMusicApi 源） ---------------- */
async function kgComments(hash, page, limit) {
  let api = '';
  try { api = String(require('./store').loadSettings().kugouCommentApi || '').trim().replace(/\/+$/, ''); } catch {}
  if (!api || !/^https?:\/\//i.test(api)) {
    return { total: 0, hot: [], list: [],
      note: '酷狗官方评论域名已下线。可在「设置 → 音乐」里填入自建 KuGouMusicApi 地址后读取该平台评论。',
      url: `https://www.kugou.com/song/#hash=${encodeURIComponent(hash)}` };
  }
  // 先按 hash 取评论数与 mixsongid，再拉评论列表
  const cnt = await jfetch(`${api}/comment/count?hash=${encodeURIComponent(hash)}`, {}, 9000).catch(() => null);
  const mix = String(cnt?.data?.mixsongid || cnt?.mixsongid || '');
  if (!mix) throw new Error('自建 API 未返回 mixsongid');
  const j = await jfetch(`${api}/comment/music?mixsongid=${encodeURIComponent(mix)}&page=${page}&pagesize=${limit}`, {}, 11000);
  const rows = j?.data?.commentlist || j?.data?.list || j?.commentlist || [];
  const map = c => ({
    user: txt(c.user_name || c.nickname || c.nick) || '酷狗用户',
    avatar: String(c.avatar || c.user_pic || ''),
    content: txt(c.content || c.comment_content),
    time: txt(c.time || c.add_time),
    liked: Number(c.like_num || c.liked_count) || 0,
    reply: Number(c.reply_num) || 0
  });
  return {
    total: Number(j?.data?.commenttotal || cnt?.data?.comment_total) || 0,
    hot: page === 1 ? (j?.data?.hot_commentlist || []).map(map).filter(x => x.content) : [],
    list: rows.map(map).filter(x => x.content),
    url: `https://www.kugou.com/song/#hash=${encodeURIComponent(hash)}`
  };
}

/* ---------------- QQ音乐 ---------------- */
async function txSongId(mid) {
  if (/^\d+$/.test(String(mid))) return String(mid);
  const j = await jfetch(`https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${encodeURIComponent(mid)}&format=json`, { Referer: 'https://y.qq.com/' });
  const id = j?.data?.[0]?.id;
  if (!id) throw new Error('未找到 QQ音乐歌曲 ID');
  return String(id);
}
async function txComments(mid, page, limit) {
  const id = await txSongId(mid);
  const u = `https://c.y.qq.com/base/fcgi-bin/fcg_global_comment_h5.fcg?format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0&cid=205360772&reqtype=2&biztype=1&topid=${encodeURIComponent(id)}&cmd=8&pagesize=${limit}&pagenum=${page - 1}&lasthotcommentid=&domain=qq.com`;
  const j = await jfetch(u, { Referer: 'https://y.qq.com/' });
  if (j && j.code !== 0 && j.code !== undefined) throw new Error('QQ音乐返回 code=' + j.code);
  const map = c => ({
    user: txt(c.nick || c.nickname) || 'QQ音乐用户',
    avatar: String(c.avatarurl || ''),
    content: txt(c.rootcommentcontent || c.content || c.middlecommentcontent),
    time: ts(c.time) || txt(c.commit_time),
    liked: Number(c.praisenum || c.praise_num) || 0,
    reply: Number(c.replynum) || 0
  });
  const pack = x => (x && Array.isArray(x.commentlist) ? x.commentlist : []).map(map).filter(c => c.content);
  return {
    total: Number(j.comment?.commenttotal) || 0,
    hot: page === 1 ? pack(j.hot_comment) : [],
    list: pack(j.comment),
    url: `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(mid)}`
  };
}

/* ---------------- 入口 ---------------- */
async function getComments(opts = {}) {
  const src = String(opts.source || 'kw').toLowerCase();
  const key = src === 'qq' ? 'tx' : (src === 'kugou' ? 'kg' : src);
  const p = PLATFORM[src] || { name: '音乐平台', color: '#2f8cff' };
  const id = String(opts.songmid || '').trim();
  const page = Math.min(20, Math.max(1, Number(opts.page) || 1));
  const limit = Math.min(50, Math.max(5, Number(opts.limit) || 20));
  const base = { platform: key, platformName: p.name, color: p.color, page, total: 0, hot: [], list: [], url: '', note: '' };

  if (!id) return { ...base, note: '这首歌缺少平台歌曲 ID，无法读取评论。' };
  try {
    if (key === 'wy') return { ...base, ...(await wyComments(id, page, limit)) };
    if (key === 'tx') return { ...base, ...(await txComments(id, page, limit)) };
    if (key === 'kw') return { ...base, ...(await kwComments(id, page, limit)) };
    if (key === 'kg') return { ...base, ...(await kgComments(id, page, limit)) };
    return { ...base, note: '该平台暂不支持评论读取。' };
  } catch (e) {
    return { ...base, note: `${p.name}评论读取失败：${e.message}。可点击下方按钮到平台查看。` };
  }
}

module.exports = { getComments, PLATFORM };
