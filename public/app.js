import { goldDungeonStages } from './stageData.js';
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore, doc, getDoc, updateDoc, collection, query, orderBy, limit, onSnapshot, serverTimestamp, writeBatch, where, arrayUnion, getDocs, addDoc, deleteDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js";

// 1. Firebase 설정
const firebaseConfig = {
    apiKey: "AIzaSyAkRKDT-GiIsjF52rhdYKnsdV79PlTkhYQ",
    authDomain: "xpquest-caff7.firebaseapp.com",
    projectId: "xpquest-caff7",
    storageBucket: "xpquest-caff7.firebasestorage.app",
    messagingSenderId: "816654817452",
    appId: "1:816654817452:web:715ec34510b654924c8c20"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app, 'us-central1');

// 전역 상태 및 유틸리티
let currentUserData = null;
let currentRankType = 'xp';
const $ = id => document.getElementById(id);
const showEl = (id, show = true) => { if ($(id)) $(id).style.display = show ? 'block' : 'none'; };
const todayStr = () => new Date().toISOString().split('T')[0];

let currentBattle = {
    floor: 0,
    hp: 0,
    maxHp: 0,
    timer: null,
    timeLeft: 10.0,
    skillCooldown: 0
};

console.log("XPQUEST 보안 모드 가동! 모든 수정은 서버에서 처리됩니다.");

// 경험치 던전 스테이지 정보
const xpDungeonStages = [
    { level: 1, name: "🌿 1레벨 던전", atk: 7,  hp: 100,  reward: 30,  maxTurns: 10, minLevel: 1,  img: "img/monster_img/XPDungeonLv1Monster.png" },
    { level: 2, name: "🔥 2레벨 던전", atk: 30, hp: 500,  reward: 60,  maxTurns: 20, minLevel: 1,  img: "img/monster_img/XPDungeonLv2Monster.png" },
    { level: 3, name: "💀 3레벨 던전", atk: 50, hp: 800,  reward: 100, maxTurns: 30, minLevel: 1,  img: "img/monster_img/XPDungeonLv3Monster.png" },
    { level: 4, name: "👑 4레벨 던전", atk: 70, hp: 1200, reward: 150, maxTurns: 30, minLevel: 10, img: "img/monster_img/XPDungeonLv3Monster.png" },
];



// ─── [직업 데이터] ───
const JOB_CLIENT_DATA = {
    '무직': { icon: '👤', color: '#94a3b8', desc: '', skill: '', skillDesc: '' },
    '전사': { icon: '⚔️', color: '#ef4444', desc: '근접 전투의 달인. ATK +5', skill: '⚔️ 삼연격', skillDesc: '3타 연속 공격. 타수마다 데미지가 증가한다.' },
    '마법사': { icon: '🔮', color: '#8b5cf6', desc: '강력한 마법으로 적을 제압. ATK +5', skill: '⚡ 체인라이트닝', skillDesc: '번개가 연쇄 발동. 50% 확률로 계속 이어진다.' },
    '궁수': { icon: '🏹', color: '#22c55e', desc: '정확한 화살로 적을 공격. ATK +5', skill: '🏹 더블샷', skillDesc: '2발을 연속으로 명중시킨다.' },
    '도적': { icon: '🗡️', color: '#f59e0b', desc: '빠른 기동력의 암습자. ATK +5', skill: '🥷 암습', skillDesc: '랜덤 배율로 기습 공격. 월드 보스 한정으로 데미지의 50%를 골드로 획득한다.' },
    '특수': { icon: '⭐', color: '#06b6d4', desc: '균형 잡힌 만능 직업. ATK +5', skill: '💣 폭탄', skillDesc: '랜덤 폭발. 운이 좋으면 대폭발, 나쁘면 자폭.' },
};
// ─── [스킬 데이터] ───
const SKILL_DATA = {
    // 1차 직업
    '전사':   { name: '삼연격', icon: '⚔️', desc: '3연속 공격', hits: [1.2, 1.3, 1.5], critChance: 0.1, cooldown: 15 },
    '마법사': { name: '체인 라이트닝', icon: '⚡', desc: 'ATK x2.0 (10% 크리)', hits: [2.0], critChance: 0.1, cooldown: 20 },
    '궁수':   { name: '더블샷', icon: '🏹', desc: '2연속 화살', hits: [1.5, 2.0], critChance: 0.05, cooldown: 12 },
    '도적':   { name: '암습', icon: '🗡️', desc: 'ATK x2.5 (15% 크리)', hits: [2.5], critChance: 0.15, cooldown: 18 },
    '특수':   { name: '폭탄', icon: '💣', desc: '랜덤 폭발 x1~x4', hits: 'random', critChance: 0, cooldown: 20 },
};

// ─── [장비 슬롯 정의] ───
const EQUIPMENT_SLOTS = [
    { key: 'weapon',   name: '무기',   icon: '⚔️' },
    { key: 'helmet',   name: '헬멧',   icon: '⛑️' },
    { key: 'armor',    name: '갑옷',   icon: '🛡️' },
    { key: 'boots',    name: '신발',   icon: '👟' },
    { key: 'gloves',   name: '장갑',   icon: '🧤' },
    { key: 'necklace', name: '목걸이', icon: '📿' },
    { key: 'earring',  name: '귀걸이', icon: '💎' },
    { key: 'ring',     name: '반지',   icon: '💍' },
];

// ─── [상점 카탈로그] ───
const SHOP_CATALOG = [
    { key: 'armor',    name: '천갑옷',     desc: '강화 시 최대 HP 증가 (+10 HP/레벨)', price: 100,  icon: '🛡️', consumable: false },
    { key: 'jobReset', name: '전직 변경권', desc: '현재 직업을 초기화하고 다시 전직할 수 있습니다', price: 1000, icon: '🔄', consumable: true },
];

const FIRST_JOBS = ['전사', '마법사', '궁수', '도적', '특수'];

// ─── [레벨 계산 로직] ───
function getLevelInfo(totalXp) {
    let level = 1, nextLevelXp = 100, accumulatedXp = 0;
    while (totalXp >= accumulatedXp + nextLevelXp) {
        accumulatedXp += nextLevelXp;
        level++;
        nextLevelXp = (level % 5 === 0) ? Math.floor(nextLevelXp * 1.7) : Math.floor(nextLevelXp * 1.1);
    }
    const xpInCurrentLevel = totalXp - accumulatedXp;
    const progress = (xpInCurrentLevel / nextLevelXp) * 100;
    return { level, progress: Math.min(progress, 100), xpInCurrentLevel, nextLevelXp };
}

// ─── [인증 시스템] ───
window.doLogin = async () => {
    const id = $('login-id').value.trim().toLowerCase();
    const pw = $('login-pw').value;
    if (!id || !pw) return alert("아이디와 비밀번호를 입력해주세요.");
    try {
        await signInWithEmailAndPassword(auth, id + '@xpquest.local', pw);
    } catch (e) {
        alert("로그인 실패: 아이디 또는 비밀번호를 확인하세요.");
    }
};

window.logout = () => { if (confirm("로그아웃하시겠습니까?")) signOut(auth).then(() => location.reload()); };

window.doSignup = async () => {
    const id = $('join-id').value.trim().toLowerCase();
    const nick = $('join-nick').value.trim(), pw = $('join-pw').value;
    if (!id || !nick || pw.length < 6) return alert("정보를 모두 입력해주세요 (비밀번호 6자 이상).");
    try {
        const idSnap = await getDoc(doc(db, 'usernames', id));
        if (idSnap.exists()) return alert("이미 사용 중인 아이디입니다.");
        const userCredential = await createUserWithEmailAndPassword(auth, id + '@xpquest.local', pw);
        const batch = writeBatch(db);
        const uid = userCredential.user.uid;

        // [수정된 부분] 회원가입 시 기본 무기 정보(이름, 이미지)를 확실히 부여합니다.
        batch.set(doc(db, 'users', uid), {
            uid, id, nick, xp: 0, gold: 100, power: 10, hp: 100, maxHp: 100,
            equipment: {
                weapon: {
                    level: 0,
                    failStack: 0,
                    bonusAtk: 0,
                    name: "기본검",                // 신규 가입자용 이름
                    img: "img/weapon_img/기본검.png" // 신규 가입자용 이미지 경로
                }
            },
            // 골드 던전 데이터
            goldDungeon: {
                topFloor: 1,           // 현재 도전 가능한 층
                lastClear: null        // 마지막 클리어 시각 (10분 쿨타임용)
            },
            xpDungeon: { lastPlayed: {} },
            friends: [], lastAttend: '', createdAt: serverTimestamp()
        });

        batch.set(doc(db, 'usernames', id), { uid });
        await batch.commit();
        location.reload();
    } catch (e) { alert("가입 실패: " + e.message); }
};

// ─── [친구 시스템] ───
async function renderFriends() {
    if (!currentUserData || !auth.currentUser) return;

    const qReq = query(collection(db, 'friendRequests'), where('to', '==', auth.currentUser.uid), where('status', '==', 'pending'));
    onSnapshot(qReq, snap => {
        let h = '';
        snap.forEach(d => {
            const data = d.data();
            h += `<div class="rank-item" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <span>💌 ${data.fromNick}</span>
                <button class="btn-main active" style="width:auto; padding:4px 10px; font-size:12px;" onclick="window.acceptF('${d.id}', '${data.from}')">수락</button>
            </div>`;
        });
        const reqDiv = $('friend-requests');
        if (reqDiv) reqDiv.innerHTML = h || '<p style="font-size:11px; color:#555;">요청이 없습니다.</p>';
    });

    let fHtml = '';
    const friends = currentUserData.friends || [];
    for (const fUid of friends) {
        const fSnap = await getDoc(doc(db, 'users', fUid));
        if (fSnap.exists()) {
            const f = fSnap.data();
            const fInfo = getLevelInfo(f.xp || 0);
            const fJobIcon = JOB_CLIENT_DATA[f.job || '무직']?.icon || '👤';
            fHtml += `<div class="rank-item"><div class="rank-info"><div class="rank-nick">${fJobIcon} ${f.nick}</div><div class="rank-lv">Lv.${fInfo.level}</div></div></div>`;
        }
    }
    const listDiv = $('friend-list');
    if (listDiv) listDiv.innerHTML = fHtml || '<p style="font-size:11px; color:#555;">친구가 없습니다.</p>';
}

window.searchFriend = async () => {
    const nick = $('friend-search-id').value.trim();
    if (nick.length < 2) return alert("두 글자 이상 입력하세요.");
    const q = query(collection(db, 'users'), where('nick', '==', nick), limit(5));
    const snap = await getDocs(q);
    let h = '';
    snap.forEach(d => {
        const u = d.data();
        if (u.uid === auth.currentUser.uid) return;
        const isF = currentUserData.friends?.includes(u.uid);
        h += `<div class="rank-item" style="display:flex; justify-content:space-between; align-items:center;">
            <span>👤 ${u.nick}</span>
            ${isF ? '<span style="font-size:12px;color:var(--accent);">친구</span>' : `<button class="btn-main active" style="width:auto;padding:5px 10px;font-size:12px;" onclick="window.sendReq('${u.uid}')">요청</button>`}
        </div>`;
    });
    $('search-result').innerHTML = h || '검색 결과 없음';
};

window.sendReq = (tUid) => callOnce(`sendReq_${tUid}`, async () => {
    const rId = `${auth.currentUser.uid}_${tUid}`;
    await setDoc(doc(db, 'friendRequests', rId), { from: auth.currentUser.uid, fromNick: currentUserData.nick, to: tUid, status: 'pending', createdAt: serverTimestamp() });
    alert('요청 완료!');
});

window.acceptF = (rid, fUid) => callOnce(`acceptF_${rid}`, async () => {
    try {
        const acceptFriendRequest = httpsCallable(functions, 'acceptFriendRequest');
        await acceptFriendRequest({ rid, fUid });
    } catch (e) { alert("친구 수락 실패"); }
});

// ─── [알림 시스템] ───
function listenNotifications() {
    const q = query(collection(db, `users/${auth.currentUser.uid}/notifications`), where('isRead', '==', false), orderBy('createdAt', 'desc'));
    onSnapshot(q, snap => {
        const badge = $('noti-count');
        if (badge) {
            badge.textContent = snap.size > 9 ? '9+' : snap.size;
            badge.style.display = snap.size > 0 ? 'block' : 'none';
        }
        let html = '';
        snap.forEach(d => {
            const n = d.data();
            if (n.type === 'worldBoss') {
                html += `<div class="noti-item" style="padding:10px; border-bottom:1px solid #ffffff05; cursor:pointer;" onclick="window.readNoti('${d.id}')">
                    <span style="color:#ef4444; font-size:13px;">${n.message}</span></div>`;
            } else {
                html += `<div class="noti-item" style="padding:10px; border-bottom:1px solid #ffffff05; cursor:pointer;" onclick="window.focusPost('${n.postId}', '${d.id}')">
                    <b>${n.fromNick}</b>님이 댓글을 남겼습니다.<br>
                    <small style="color:#94a3b8;">"${n.postContent ? n.postContent.substring(0, 10) : ""}..."</small></div>`;
            }
        });
        $('noti-popup').innerHTML = html || '<p style="font-size:11px; color:#555; text-align:center; padding:10px;">알림이 없습니다.</p>';
    });
}

window.toggleNotiPopup = () => {
    const p = $('noti-popup');
    p.style.display = (p.style.display === 'block') ? 'none' : 'block';
};

window.readNoti = (notiId) => callOnce(`readNoti_${notiId}`, async () => {
    try {
        const readNotification = httpsCallable(functions, 'readNotification');
        await readNotification({ notiId });
        $('noti-popup').style.display = 'none';
    } catch (e) { console.error(e); }
});

window.focusPost = (postId, notiId) => callOnce(`focusPost_${notiId}`, async () => {
    try {
        const readNotification = httpsCallable(functions, 'readNotification');
        await readNotification({ notiId });
        window.showTab('board');
        $('noti-popup').style.display = 'none';
        setTimeout(() => {
            const el = document.querySelector(`[data-post-id="${postId}"]`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.add('highlight');
                setTimeout(() => el.classList.remove('highlight'), 2000);
                window.toggleComments(postId);
            }
        }, 600);
    } catch (e) { console.error(e); }
});

// ─── [화면 렌더링] ───
window.showTab = (t) => {
    ['home', 'ranking', 'board', 'upgrade', 'dungeon'].forEach(s => {
        showEl(s + '-section', s === t);
        const navBtn = $('nav-' + s);
        if (navBtn) navBtn.classList.toggle('active', s === t);
    });
    if (t === 'board') renderBoard();
    if (t === 'ranking') renderRanking();
    if (t === 'home') renderFriends();
    if (t === 'upgrade') renderUpgrade();
    if (t === 'dungeon') renderDungeon();
};

function renderHome() {
    if (!currentUserData) return;
    const u = currentUserData;
    const info = getLevelInfo(u.xp || 0);
    const attended = u.lastAttend === todayStr();

    const currentJob = u.job || '무직';
    const jobInfo = JOB_CLIENT_DATA[currentJob] || JOB_CLIENT_DATA['무직'];
    const canFirstJob = currentJob === '무직' && info.level >= 5;
    const jobBtnHtml = canFirstJob ?
        `<button class="btn-main active" style="margin-top:12px; background:linear-gradient(90deg,#8b5cf6,#6d28d9);" onclick="window.openJobModal()">⚔️ 직업 선택하기 (레벨 달성!)</button>` : '';

    const shopItemsHtml = SHOP_CATALOG.map(item => {
        const owned = !item.consumable && !!u.equipment?.[item.key];
        return `<div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.03); border-radius:10px; border:1px solid #2d2d4a;">
            <div style="display:flex; align-items:center; gap:12px;">
                <div style="width:44px; height:44px; display:flex; align-items:center; justify-content:center; background:rgba(255,255,255,0.05); border-radius:8px; font-size:26px;">${item.icon}</div>
                <div>
                    <div style="font-weight:bold; color:white; font-size:14px;">${item.name}</div>
                    <div style="font-size:11px; color:#94a3b8; margin-top:2px;">${item.desc}</div>
                </div>
            </div>
            <div style="text-align:right; flex-shrink:0; margin-left:10px;">
                ${owned
                    ? `<span style="font-size:12px; color:#22c55e; font-weight:bold;">✅ 보유 중</span>`
                    : `<button class="btn-main active" onclick="window.doBuyItem('${item.key}')" style="width:auto; padding:6px 14px; font-size:13px;">💰 ${item.price}G</button>`
                }
            </div>
        </div>`;
    }).join('');

    $('page-home').innerHTML = `
        <div class="xp-section">
            <div class="xp-header">
                <span class="logo">⚔️ ${u.nick}</span>
                <span class="rank-lv" style="font-size:14px;">LV.${info.level}</span>
            </div>
            <div style="text-align:center; margin:6px 0 4px 0;">
                <span style="font-size:18px;">${jobInfo.icon}</span>
                <span style="font-size:13px; color:${jobInfo.color}; font-weight:bold; margin-left:4px;">${currentJob}</span>
            </div>
            <div class="xp-bar-container">
                <div class="xp-bar-fill" style="width:${info.progress}%;"></div>
                <div class="xp-text">${info.xpInCurrentLevel} / ${info.nextLevelXp} XP</div>
            </div>
            <div class="stat-grid">
                <div class="stat-box">
                    <span class="stat-label">💰 보유 골드</span>
                    <span class="stat-value gold">${(u.gold || 0).toLocaleString()} G</span>
                </div>
                <div class="stat-box">
                    <span class="stat-label">🗡️ 공격력</span>
                    <span class="stat-value" style="color:#f87171;">${u.power || 10} ATK</span>
                </div>
                <div class="stat-box">
                    <span class="stat-label">❤️ 체력</span>
                    <span class="stat-value" style="color:#f87171;">${u.maxHp ?? u.hp ?? 100} HP</span>
                </div>
            </div>
            ${jobBtnHtml}
        </div>
        <div class="card">
            <div class="card-title">📅 오늘의 퀘스트</div>
            ${attended ?
            `<button class="btn-main active" style="background:#2d2d4a; color:#555; cursor:default;" disabled>✅ 출석 완료</button>` :
            `<button class="btn-main active" onclick="window.doAttend()">일일 보상 받기 (+50 XP / +10 G)</button>`
        }
            <button class="btn-main active" style="margin-top:12px; background:linear-gradient(90deg, #f59e0b, #d97706);" onclick="window.doGamble()">🎰 골드 랜덤 박스 (100 G)</button>
            <div class="gamble-info">
                최대 500G 획득 가능! (꽝 있음)
                <span class="gamble-percent">500G(5%) / 200G(15%) / 100G(15%) / 50G(40%) / 0G(25%)</span>
            </div>
        </div>
        <div class="card">
            <div class="card-title">🛒 상점</div>
            ${shopItemsHtml}
        </div>`;
}

// ─── [직업 선택 모달] ───
window.openJobModal = () => {
    const jobs = FIRST_JOBS;
    $('job-modal-title').textContent = '⚔️ 직업 선택';
    $('job-modal-desc').textContent = '레벨 5 달성! 직업은 한 번만 선택 가능합니다.';
    $('job-options-grid').innerHTML = jobs.map(job => {
        const j = JOB_CLIENT_DATA[job];
        return `<div onclick="window.doChangeJob('${job}')"
            style="cursor:pointer; background:rgba(255,255,255,0.03); border:1px solid #2d2d4a; border-radius:12px; padding:15px; text-align:center;"
            onmouseover="this.style.borderColor='${j.color}'; this.style.background='rgba(255,255,255,0.07)'"
            onmouseout="this.style.borderColor='#2d2d4a'; this.style.background='rgba(255,255,255,0.03)'">
            <div style="font-size:32px;">${j.icon}</div>
            <div style="font-weight:bold; color:${j.color}; margin:6px 0 4px 0;">${job}</div>
            <div style="font-size:11px; color:#94a3b8; margin-bottom:8px;">${j.desc}</div>
            <div style="background:rgba(0,0,0,0.3); border-radius:8px; padding:6px; border:1px solid rgba(255,255,255,0.05);">
                <div style="font-size:12px; font-weight:bold; color:${j.color};">${j.skill}</div>
                <div style="font-size:10px; color:#64748b; margin-top:3px;">${j.skillDesc}</div>
            </div>
        </div>`;
    }).join('');
    $('job-modal').style.display = 'block';
};

window.closeJobModal = () => { $('job-modal').style.display = 'none'; };

window.doChangeJob = (jobName) => callOnce('changeJob', async () => {
    if (!confirm(`[${jobName}] 직업을 선택하시겠습니까?`)) return;
    try {
        const changeJob = httpsCallable(functions, 'changeJob');
        const result = await changeJob({ jobName });
        if (result.data.status === "success") {
            alert(`✅ ${JOB_CLIENT_DATA[jobName].icon} ${jobName} 직업을 선택했습니다!`);
            window.closeJobModal();
        }
    } catch (e) {
        alert("직업 선택 실패: " + e.message);
    }
});

async function renderBoard() {
    // 1. 현재 로그인한 사용자의 UID를 미리 가져옵니다.
    const currentUid = auth.currentUser ? auth.currentUser.uid : null;

    onSnapshot(query(collection(db, 'posts'), orderBy('createdAt', 'desc')), snap => {
        let html = '';
        snap.forEach(d => {
            const p = d.data();
            const pid = d.id;
            
            // 2. 현재 유저가 게시글 작성자인지 확인합니다.
            const isMyPost = (currentUid === p.uid);

            html += `<div class="post-card" data-post-id="${pid}" style="margin-bottom:15px; padding:15px; background:rgba(255,255,255,0.02); border-radius:10px;">
                <div class="post-header" style="display:flex; justify-content:space-between; align-items:center;">
                    <b>${p.nick}</b>
                    <div style="display:flex; gap:8px; align-items:center;">
                        <small style="color:#555;">${p.date}</small>
                        
                        ${isMyPost ? `<button class="delete-btn" onclick="window.deletePost('${pid}')" style="background:none; border:1px solid #f87171; color:#f87171; font-size:10px; padding:2px 6px; border-radius:4px; cursor:pointer;">삭제</button>` : ''}
                    </div>
                </div>
                <div class="post-content" style="margin:10px 0; font-size:14px;">${p.content}</div>
                <button onclick="window.toggleComments('${pid}')" style="background:none; border:none; color:var(--accent); font-size:12px; cursor:pointer;">💬 댓글 ${p.commentCount || 0}</button>
                <div id="comment-section-${pid}" style="display:none; margin-top:10px; background:#000; padding:10px; border-radius:8px;">
                    <div id="comment-list-${pid}"></div>
                    <div style="display:flex; gap:5px; margin-top:10px;">
                        <input id="comment-input-${pid}" class="inp" style="margin-bottom:0; flex:1;"
                            onkeydown="if(event.key==='Enter') window.addComment('${pid}')">
                        <button id="comment-btn-${pid}" onclick="window.addComment('${pid}')" style="background:var(--accent); border:none; padding:5px 10px; border-radius:5px; color:white; cursor:pointer; min-width:50px;">확인</button>
                    </div>
                </div>
            </div>`;
        });
        $('post-list').innerHTML = html || '글이 없습니다.';
    });
}

let currentUpgradeSlot = 'weapon';

window.selectUpgradeSlot = (key) => {
    currentUpgradeSlot = key;
    renderUpgrade();
};

function renderUpgradeDisplay(u) {
    const displayDiv = $('upgrade-display');
    if (!displayDiv) return;

    const goldBar = `<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px; padding:10px 15px; background:rgba(0,0,0,0.2); border-radius:10px;">
        <span style="font-size:13px; color:#94a3b8;">💰 보유 골드</span>
        <span style="font-size:18px; font-weight:bold; color:var(--gold);">${(u.gold || 0).toLocaleString()} G</span>
    </div>`;

    function pityBlock(level, failStack, upgradeCost, onClickFn) {
        const maxPity = 7 + level;
        const pityPct = (failStack / maxPity) * 100;
        const prob = Math.max(5, 75 - level * 5);
        return `
        <div class="pity-container" style="margin:20px 0;">
            <div style="display:flex; justify-content:space-between; font-size:11px; color:#94a3b8; margin-bottom:6px;">
                <span>천장 게이지 (MAX 시 100% 성공)</span>
                <span>${failStack} / ${maxPity}</span>
            </div>
            <div style="background:#00000088; height:24px; border-radius:12px; position:relative; overflow:hidden; border:1px solid #3f3f5f;">
                <div style="background:linear-gradient(90deg,#8b5cf6,#d946ef); width:${pityPct}%; height:100%; transition:width 0.5s;"></div>
                <div style="position:absolute; width:100%; text-align:center; top:0; font-family:'Black Han Sans'; font-size:12px; line-height:24px; color:white; text-shadow:1px 1px 2px rgba(0,0,0,0.8);">${failStack} / ${maxPity}</div>
            </div>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:15px;">
            <div style="background:rgba(0,0,0,0.2); padding:10px; border-radius:10px; font-size:12px;">
                <span style="color:#64748b; display:block; margin-bottom:2px;">성공 확률</span>
                <span style="font-weight:bold; color:white;">${prob}%</span>
            </div>
            <div style="background:rgba(0,0,0,0.2); padding:10px; border-radius:10px; font-size:12px;">
                <span style="color:#64748b; display:block; margin-bottom:2px;">소모 골드</span>
                <span style="font-weight:bold; color:white;">${upgradeCost.toLocaleString()} G</span>
            </div>
        </div>
        <button class="btn-main active" style="margin-top:25px;" onclick="${onClickFn}" ${level >= 15 ? 'disabled' : ''}>
            ${level >= 15 ? '최대 강화 달성' : '강화 시도'}
        </button>`;
    }

    if (currentUpgradeSlot === 'weapon') {
        const w = u.equipment?.weapon || { level:0, failStack:0, bonusAtk:0, name:'기본검', img:'img/weapon_img/기본검.png' };
        const cost = Math.floor(100 * Math.pow(1.4, w.level));
        displayDiv.innerHTML = goldBar + `
            <div style="margin-bottom:20px; text-align:center;">
                <img src="${w.img}" alt="${w.name}" style="width:90px; height:90px; object-fit:contain; filter:drop-shadow(0 0 10px rgba(139,92,246,0.5));">
            </div>
            <div style="font-family:'Black Han Sans'; font-size:24px; color:var(--gold); margin-bottom:5px;">${w.name} +${w.level}</div>
            <div style="font-size:14px; color:#94a3b8; margin-bottom:15px;">공격력 보너스: +${w.bonusAtk} ATK</div>
            ${pityBlock(w.level, w.failStack, cost, "window.doUpgradeWeapon()")}`;

    } else if (currentUpgradeSlot === 'armor') {
        const a = u.equipment?.armor;
        if (!a) {
            displayDiv.innerHTML = goldBar + `<p style="text-align:center; color:#555; padding:20px;">상점에서 천갑옷을 구매하면 강화할 수 있습니다.</p>`;
            return;
        }
        const cost = Math.floor(100 * Math.pow(1.4, a.level));
        displayDiv.innerHTML = goldBar + `
            <div style="margin-bottom:20px; text-align:center;">
                <div style="font-size:72px;">${EQUIPMENT_SLOTS.find(s=>s.key==='armor').icon}</div>
            </div>
            <div style="font-family:'Black Han Sans'; font-size:24px; color:var(--gold); margin-bottom:5px;">${a.name} +${a.level}</div>
            <div style="font-size:14px; color:#94a3b8; margin-bottom:15px;">최대 HP: ${100 + (a.bonusHp || 0)} (기본 100 + 방어구 ${a.bonusHp || 0})</div>
            ${pityBlock(a.level, a.failStack, cost, "window.doUpgradeArmor()")}`;

    } else {
        displayDiv.innerHTML = `<p style="text-align:center; color:#555; padding:20px;">강화할 장비를 아래에서 선택해주세요.</p>`;
    }
}

function renderUpgrade() {
    if (!currentUserData) return;
    const u = currentUserData;

    renderUpgradeDisplay(u);

    // 8슬롯 4x2 그리드
    const listDiv = $('equipment-list');
    if (listDiv) {
        listDiv.style.display = 'grid';
        listDiv.style.gridTemplateColumns = 'repeat(4, 1fr)';
        listDiv.style.gap = '10px';
        listDiv.innerHTML = EQUIPMENT_SLOTS.map(slot => {
            const eq = u.equipment?.[slot.key];
            const isSelected = currentUpgradeSlot === slot.key;
            if (eq) {
                return `<div class="eq-item${isSelected ? ' selected' : ''}"
                    onclick="window.selectUpgradeSlot('${slot.key}')"
                    style="cursor:pointer; position:relative; aspect-ratio:1; display:flex; align-items:center; justify-content:center;
                    ${isSelected ? 'border-color:var(--accent); background:rgba(139,92,246,0.1); box-shadow:0 0 15px rgba(139,92,246,0.2);' : ''}">
                    <span style="position:absolute; top:3px; left:5px; font-size:9px; color:#94a3b8;">${slot.name}</span>
                    <span style="font-size:32px;">${slot.icon}</span>
                    <div style="position:absolute; bottom:4px; right:5px; font-size:10px; font-weight:bold; color:var(--gold); background:rgba(0,0,0,0.5); padding:1px 5px; border-radius:8px;">+${eq.level}</div>
                </div>`;
            } else {
                return `<div style="background:rgba(255,255,255,0.02); border:1px dashed #2d2d4a; border-radius:10px; aspect-ratio:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px; opacity:0.35;">
                    <span style="font-size:24px;">${slot.icon}</span>
                    <span style="font-size:9px; color:#555;">${slot.name}</span>
                </div>`;
            }
        }).join('');
    }
}

window.doBuyItem = (itemKey) => callOnce(`buyItem_${itemKey}`, async () => {
    const item = SHOP_CATALOG.find(i => i.key === itemKey);
    if (!item) return;
    if (!confirm(`${item.name}을(를) ${item.price}G에 구매하시겠습니까?`)) return;

    if (itemKey === 'jobReset') {
        try {
            const resetJob = httpsCallable(functions, 'resetJob');
            const result = await resetJob();
            if (result.data.status === 'success') {
                // 직업 선택 모달 바로 열기
                const info = getLevelInfo(currentUserData.xp || 0);
                const tier = info.level >= 10 ? 1 : 1; // 초기화 후엔 항상 1차 전직
                alert(result.data.message);
                window.openJobModal();
            }
        } catch (e) { alert(e.message || "구매 실패"); }
        return;
    }

    try {
        const buyItem = httpsCallable(functions, 'buyItem');
        const result = await buyItem({ itemType: itemKey });
        alert(result.data.message);
    } catch (e) { alert(e.message || "구매 실패"); }
});

window.doUpgradeArmor = () => callOnce('upgradeArmor', async () => {
    if (confirm("강화를 시도하시겠습니까?")) {
        try {
            const upgradeArmor = httpsCallable(functions, 'upgradeArmor');
            const result = await upgradeArmor();
            if (result.data.status === "success") alert(result.data.message);
        } catch (e) { alert(e.message || "강화 중 오류가 발생했습니다."); }
    }
});

window.doUpgradeWeapon = () => callOnce('upgradeWeapon', async () => {
    if (confirm("강화를 시도하시겠습니까?")) {
        try {
            const upgradeWeapon = httpsCallable(functions, 'upgradeWeapon');
            console.log("강화 요청 중...");

            const result = await upgradeWeapon();
            const data = result.data;

            if (data.status === "success") {
                // 성공/실패 메시지 출력
                alert(data.message);
                // 렌더링은 onSnapshot이 감지해서 자동으로 다시 일어납니다.
            }
        } catch (e) {
            console.error("강화 에러:", e);
            alert(e.message || "강화 중 오류가 발생했습니다.");
        }
    }
});

window.toggleComments = (pId) => {
    const s = $(`comment-section-${pId}`);
    const isShow = s.style.display === 'block';
    s.style.display = isShow ? 'none' : 'block';
    if (!isShow) {
        onSnapshot(query(collection(db, `posts/${pId}/comments`), orderBy('createdAt', 'asc')), snap => {
            let h = '';
            snap.forEach(cd => {
                const c = cd.data();
                h += `<div style="font-size:12px; margin-bottom:5px; display:flex; justify-content:space-between;">
                    <span><b>${c.nick}</b>: ${c.content}</span>
                    ${c.uid === auth.currentUser.uid ? `<span onclick="window.deleteComment('${pId}','${cd.id}')" style="color:red; font-size:10px; cursor:pointer;">삭제</span>` : ''}
                </div>`;
            });
            $(`comment-list-${pId}`).innerHTML = h || '<p style="color:#555; font-size:11px;">첫 댓글을 남겨보세요!</p>';
        });
    }
};

// 4시간 공유 쿨타임 남은 시간 계산 (초) - 어느 던전이든 클리어하면 전체 잠금
function getXpCooldown() {
    const last = currentUserData?.xpDungeon?.lastClear;
    if (!last) return 0;
    const lastMs = last.toMillis ? last.toMillis() : Number(last);
    return Math.max(0, 600 - (Date.now() - lastMs) / 1000);
}

function fmtCooldown(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
    return h > 0 ? `${h}시간 ${m}분` : `${m}분 ${s}초`;
}

// 던전 탭 진입 시 실행되는 메인 함수
// 던전 로비 렌더링
function getGoldCooldown() {
    const last = currentUserData?.goldDungeon?.lastClear;
    if (!last) return 0;
    const lastMs = last.toMillis ? last.toMillis() : Number(last);
    return Math.max(0, 600 - (Date.now() - lastMs) / 1000);
}

let lobbyInterval = null;

let cachedBossData = null;
let lobbyBossUnsub = null;

function updateLobbyBossStatus() {
    const el = $('lobby-boss-status');
    if (!el) return;

    if (!cachedBossData) {
        el.style.color = '#94a3b8';
        el.textContent = '💤 소환 대기 중';
        return;
    }

    // 보스 부활 대기 중
    if (cachedBossData.status === 'defeated' && cachedBossData.defeatedAt) {
        const elapsed = (Date.now() - cachedBossData.defeatedAt.toMillis()) / 1000;
        const rem = Math.max(0, Math.ceil(60 - elapsed));
        if (rem > 0) {
            el.style.color = '#f59e0b';
            el.textContent = `💀 부활 대기 ${rem}초`;
            return;
        }
    }

    // 보스 살아있음 — 내 공격 쿨타임 확인
    const myUid = auth.currentUser?.uid;
    const myRecord = cachedBossData.participants?.[myUid];
    if (myRecord?.lastAttack) {
        const lastMs = myRecord.lastAttack.toDate ? myRecord.lastAttack.toDate().getTime() : Number(myRecord.lastAttack);
        const rem = Math.max(0, 600 - (Date.now() - lastMs) / 1000);
        if (rem > 0) {
            el.style.color = '#f59e0b';
            el.textContent = `⏳ ${fmtCooldown(rem)}`;
            return;
        }
    }

    el.style.color = '#ef4444';
    el.textContent = '⚔️ 공격 가능!';
}

function updateLobbyDisplay() {
    const goldCd = getGoldCooldown();
    const keyEl = $('lobby-keys');
    if (keyEl) keyEl.textContent = goldCd > 0 ? `⏳ ${fmtCooldown(goldCd)}` : '✅ 입장 가능';

    const xpCd = getXpCooldown();
    const xpEl = $('lobby-xp-status');
    if (xpEl) xpEl.textContent = xpCd > 0 ? `⏳ ${fmtCooldown(xpCd)}` : '⚗️ 입장 가능';

    updateLobbyBossStatus();
}

window.renderDungeon = () => {
    window.changeDungeonView('view-lobby');
    updateLobbyDisplay();
    if (lobbyInterval) clearInterval(lobbyInterval);
    lobbyInterval = setInterval(updateLobbyDisplay, 1000);

    // 월드 보스 상태 실시간 구독
    if (lobbyBossUnsub) lobbyBossUnsub();
    lobbyBossUnsub = onSnapshot(doc(db, 'worldBoss', 'current'), (snap) => {
        cachedBossData = snap.exists() ? snap.data() : null;
        updateLobbyBossStatus();
    });
};

// 뷰 전환 로직
window.changeDungeonView = (viewId) => {
    // PVP 전투 중 이탈 시 경고 + 자동 패배 처리
    const currentlyInPvpBattle = document.getElementById('view-pvp-battle')?.style.display !== 'none';
    if (currentlyInPvpBattle && viewId !== 'view-pvp-battle' && pvpMatchId) {
        const confirmed = confirm('⚠️ PVP 전투 중입니다!\n나가면 자동으로 패배 처리됩니다. 정말 나가시겠습니까?');
        if (!confirmed) return;
        // 패배 처리 후 이동
        const forfeitFn = httpsCallable(functions, 'forfeitPvp');
        forfeitFn({ matchId: pvpMatchId }).catch(() => {});
        pvpMatchId = null;
    }

    ['view-lobby', 'view-stage-select', 'view-battle', 'view-world-boss', 'view-xp-select', 'view-xp-battle', 'view-pvp-lobby', 'view-pvp-queue', 'view-pvp-battle'].forEach(v => {
        showEl(v, v === viewId);
    });
    if (viewId !== 'view-world-boss') {
        if (worldBossUnsub) { worldBossUnsub(); worldBossUnsub = null; }
        if (worldBossCdInterval) { clearInterval(worldBossCdInterval); worldBossCdInterval = null; }
    }
    // PVP 뷰에서 벗어날 때 정리
    if (!['view-pvp-lobby', 'view-pvp-queue', 'view-pvp-battle'].includes(viewId)) {
        if (pvpUnsub) { pvpUnsub(); pvpUnsub = null; }
        if (pvpTimerInterval) { clearInterval(pvpTimerInterval); pvpTimerInterval = null; }
        pvpMatchId = null;
    }
    if (viewId === 'view-stage-select') renderGoldStages();
    if (viewId === 'view-world-boss') {
        if (cachedBossData?.status === 'defeated' && cachedBossData?.defeatedAt) {
            const elapsed = (Date.now() - cachedBossData.defeatedAt.toMillis()) / 1000;
            const rem = Math.ceil(60 - elapsed);
            if (rem > 0) {
                alert(`보스 부활 대기 중입니다. (${rem}초 후 부활)`);
                window.changeDungeonView('view-lobby');
                return;
            }
        }
        renderWorldBoss();
    }
    if (viewId === 'view-xp-select') renderXpStages();
    if (viewId === 'view-pvp-lobby') renderPvpLobby();
};

// ─── [월드 보스] ───
let worldBossUnsub = null;
let worldBossCdInterval = null;

function renderWorldBoss() {
    const content = $('world-boss-content');
    if (!content) return;
    if (worldBossUnsub) worldBossUnsub();
    content.innerHTML = `<div style="text-align:center; padding:20px; color:#94a3b8;">로딩 중...</div>`;

    // 진입 시 서버에서 소환 여부 체크
    const checkWorldBoss = httpsCallable(functions, 'checkWorldBoss');
    checkWorldBoss().catch(() => {});

    // 기존 interval 정리
    if (worldBossCdInterval) clearInterval(worldBossCdInterval);

    // 1초마다 쿨타임 업데이트
    worldBossCdInterval = setInterval(() => {
        const myUid = auth.currentUser?.uid;
        const cdEl = $('wb-cooldown-text');
        const btnEl = $('wb-attack-btn');
        const spawnEl = $('wb-spawn-text');

        if (cdEl && myUid) {
            // 공격 쿨타임 카운트다운
            const lastAttackRaw = cdEl.dataset.lastAttack;
            if (lastAttackRaw) {
                const elapsed = (Date.now() - Number(lastAttackRaw)) / 1000;
                const rem = Math.max(0, Math.ceil(600 - elapsed));
                if (rem > 0) {
                    const h = Math.floor(rem / 3600), m = Math.floor((rem % 3600) / 60), s = rem % 60;
                    cdEl.textContent = `쿨타임: ${h > 0 ? h + '시간 ' : ''}${m}분 ${s}초`;
                    if (btnEl) btnEl.disabled = true;
                } else {
                    cdEl.textContent = '';
                    if (btnEl) btnEl.disabled = false;
                }
            }
        }

        if (spawnEl) {
            // 소환 카운트다운 (처치 후 1분)
            const defeatedAtRaw = spawnEl.dataset.defeatedAt;
            if (defeatedAtRaw) {
                const elapsed = (Date.now() - Number(defeatedAtRaw)) / 1000;
                const rem = Math.max(0, Math.ceil(60 - elapsed));
                if (rem > 0) {
                    spawnEl.textContent = `⏳ 다음 소환까지 ${rem}초`;
                } else {
                    spawnEl.textContent = '새로운 보스 소환 중... 새로고침해주세요';
                }
            }
        }
    }, 1000);

    worldBossUnsub = onSnapshot(doc(db, 'worldBoss', 'current'), (snap) => {
        if (!snap.exists()) {
            content.innerHTML = `<div class="card" style="text-align:center; padding:30px;">
                <div style="font-size:48px;">💤</div>
                <div style="color:#94a3b8; margin-top:10px;">보스를 소환하는 중입니다...</div>
            </div>`;
            return;
        }
        const boss = snap.data();
        const hpPercent = Math.max(0, (boss.hp / boss.maxHp) * 100);
        const participants = boss.participants || {};
        const participantCount = Object.keys(participants).length;
        const myRecord = participants[auth.currentUser?.uid];
        const myDamage = myRecord?.damage || 0;
        const isDefeated = boss.status === 'defeated';

        let canAttack = true, cooldownText = '';
        if (myRecord?.lastAttack) {
            const elapsed = (Date.now() - (myRecord.lastAttack.toDate?.() || new Date(0)).getTime()) / 1000;
            if (elapsed < 600) {
                const rem = Math.ceil(600 - elapsed);
                cooldownText = `${Math.floor(rem / 60)}분 ${rem % 60}초`;
                canAttack = false;
            }
        }

        const sorted = Object.entries(participants).sort((a, b) => b[1].damage - a[1].damage).slice(0, 5);
        const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
        const rankHtml = sorted.map(([, p], i) => {
            const jIcon = JOB_CLIENT_DATA[p.job || '무직']?.icon || '👤';
            return `<div class="rank-item">
                <div class="rank-num">${medals[i]}</div>
                <div class="rank-info"><div class="rank-nick">${jIcon} ${p.nick}</div></div>
                <div class="rank-xp">${p.damage.toLocaleString()} DMG</div>
            </div>`;
        }).join('');

        content.innerHTML = `
            <div class="card" style="padding:0; overflow:hidden; position:relative;">
                <div style="position:relative; display:inline-block; width:100%;">
                    <img id="wb-boss-img" src="img/monster_img/WorldBoss.png" alt="WorldBoss"
                        style="width:100%; display:block; ${isDefeated ? 'filter:grayscale(1) opacity(0.4);' : ''}">
                    <div id="wb-hit-flash" style="position:absolute; inset:0; background:#ff0000; opacity:0; pointer-events:none; border-radius:0;"></div>
                </div>
                <div style="padding:20px; text-align:center;">
                    <div style="font-family:'Black Han Sans'; font-size:22px; color:${isDefeated ? '#555' : '#ef4444'}; margin-bottom:15px;">
                        ${isDefeated ? '처치 완료' : '👹 월드 보스'}
                    </div>
                    <div style="margin-bottom:15px;">
                        <div style="display:flex; justify-content:space-between; font-size:12px; color:#94a3b8; margin-bottom:6px;">
                            <span>HP</span><span style="letter-spacing:2px; color:#ef4444;">???</span>
                        </div>
                        <div style="background:#1a1a2e; height:22px; border-radius:11px; overflow:hidden; border:1px solid #2d2d4a;">
                            <div style="background:${hpPercent > 30 ? 'linear-gradient(90deg,#ef4444,#dc2626)' : 'linear-gradient(90deg,#7c3aed,#6d28d9)'}; width:${hpPercent}%; height:100%; transition:width 0.5s;"></div>
                        </div>
                    </div>
                    <div style="font-size:12px; color:#94a3b8; margin-bottom:15px;">
                        👥 ${participantCount}명 참여 | 내 기여: <span style="color:#f87171;">${myDamage.toLocaleString()} DMG</span>
                    </div>
                    ${!isDefeated ? `
                        <button class="btn-main active" onclick="window.doAttackWorldBoss()"
                            style="background:linear-gradient(90deg,#ef4444,#dc2626);"
                            id="wb-attack-btn" ${canAttack ? '' : 'disabled'}>
                            ⚔️ 보스 공격!
                        </button>
                        <div id="wb-cooldown-text" style="font-size:12px; color:#f59e0b; margin-top:6px; height:18px;"
                            data-last-attack="${myRecord?.lastAttack ? (myRecord.lastAttack.toDate?.() || new Date(0)).getTime() : ''}">
                            ${cooldownText ? `쿨타임: ${cooldownText}` : ''}
                        </div>
                        <div id="wb-skill-log" style="font-size:13px; color:#a78bfa; margin-top:8px; min-height:18px;"></div>
                    ` : `
                        <div style="color:#8b5cf6; font-size:14px; font-weight:bold;">🎉 보스 처치!</div>
                        <div id="wb-spawn-text" style="font-size:12px; color:#94a3b8; margin-top:6px;"
                            data-defeated-at="${boss.defeatedAt ? (boss.defeatedAt.toDate?.() || new Date(0)).getTime() : ''}"></div>
                    `}
                </div>
            </div>
            ${participantCount > 0 ? `<div class="card"><div class="card-title">🏆 기여 랭킹</div>${rankHtml}</div>` : ''}`;
    });
}

function showWbHitEffect(damage) {
    // 보스 흔들림
    const img = $('wb-boss-img');
    if (img) {
        img.classList.remove('boss-shake');
        void img.offsetWidth; // reflow
        img.classList.add('boss-shake');
        setTimeout(() => img.classList.remove('boss-shake'), 400);
    }

    // 빨간 플래시
    const flash = $('wb-hit-flash');
    if (flash) {
        flash.style.animation = 'none';
        void flash.offsetWidth;
        flash.style.animation = 'hitFlash 0.3s ease-out forwards';
    }

    // 데미지 숫자 팝업
    const container = img?.parentElement;
    if (container) {
        const popup = document.createElement('div');
        popup.className = 'damage-popup';
        popup.textContent = `-${damage.toLocaleString()}`;
        popup.style.left = `${30 + Math.random() * 40}%`;
        popup.style.top = `${30 + Math.random() * 30}%`;
        container.appendChild(popup);
        setTimeout(() => popup.remove(), 900);
    }
}

window.doAttackWorldBoss = async () => {
    const btn = $('wb-attack-btn');
    if (btn) { btn.disabled = true; btn.textContent = '⚔️ 공격 중...'; }
    try {
        const fn = httpsCallable(functions, 'attackWorldBoss');
        const result = await fn();
        const d = result.data;
        showWbHitEffect(d.damage);
        // 스킬명 + 골드 보너스 표시
        const logEl = $('wb-skill-log');
        if (logEl) {
            const detail = d.hitLog ? d.hitLog.join(' / ') : `${d.damage} 데미지`;
            logEl.textContent = `${d.skillName} — ${detail}`;
        }
        if (d.isDefeated) setTimeout(() => alert(`🎉 보스 처치! 보상이 지급되었습니다!`), 500);
    } catch (e) {
        alert(e.message || "공격 실패");
        if (btn) { btn.disabled = false; btn.textContent = '⚔️ 보스 공격!'; }
    }
};

// 전투 시작 로직
window.startBattle = (floor) => {
    const cd = getGoldCooldown();
    if (cd > 0) return alert(`아직 쿨타임 중입니다. (${fmtCooldown(cd)} 후 입장 가능)`);

    const stage = goldDungeonStages.find(s => s.floor === floor);
    if (!stage) return;

    currentBattle = {
        floor: floor,
        hp: stage.hp,
        maxHp: stage.hp,
        timeLeft: 10.0,
        skillCooldown: 0
    };

    $('battle-stage-title').textContent = stage.name;
    $('boss-image').src = stage.img;
    updateBattleUI();
    window.changeDungeonView('view-battle');

    // 타이머 시작
    if (currentBattle.timer) clearInterval(currentBattle.timer);
    currentBattle.timer = setInterval(() => {
        currentBattle.timeLeft -= 0.1;
        $('battle-timer-display').textContent = currentBattle.timeLeft.toFixed(1);

        if (currentBattle.timeLeft <= 0) {
            clearInterval(currentBattle.timer);
            alert("시간 초과! 패배했습니다.");
            window.changeDungeonView('view-stage-select');
        }
    }, 100);
};

// 데미지 처리
window.dealDamage = () => {
    if (currentBattle.hp <= 0) return;

    // 유저 파워만큼 차감
    currentBattle.hp -= (currentUserData.power || 10);

    // 타격 효과 (Flash)
    const flash = $('hit-flash');
    flash.style.display = 'block';
    setTimeout(() => flash.style.display = 'none', 50);

    // 흔들림 효과
    const img = $('boss-image');
    img.classList.add('shake');
    setTimeout(() => img.classList.remove('shake'), 100);

    updateBattleUI();

    if (currentBattle.hp <= 0) {
        clearInterval(currentBattle.timer);
        finishBattle();
    }
};

function renderSkillBtn() {
    const area = $('skill-btn-area');
    if (!area) return;
    const job = currentUserData?.job || '무직';
    const skill = SKILL_DATA[job];
    if (!skill) { area.innerHTML = ''; return; }
    area.innerHTML = `
        <button id="skill-btn" class="btn-main active"
            style="background:linear-gradient(90deg,#8b5cf6,#6d28d9); width:100%; font-size:14px;"
            onclick="window.useSkill()">
            ${skill.icon} ${skill.name} <span style="font-size:11px; color:#ddd; margin-left:6px;">${skill.desc}</span>
        </button>
        <div id="skill-cd-text" style="font-size:11px; color:#94a3b8; text-align:center; margin-top:4px; height:16px;"></div>`;
}

function updateSkillBtn() {
    const btn = $('skill-btn');
    const cdText = $('skill-cd-text');
    if (!btn) return;
    if (currentBattle.skillCooldown > 0) {
        btn.disabled = true;
        btn.style.opacity = '0.45';
        if (cdText) cdText.textContent = `쿨타임 ${currentBattle.skillCooldown.toFixed(1)}초`;
    } else {
        btn.disabled = false;
        btn.style.opacity = '1';
        if (cdText) cdText.textContent = '스킬 사용 가능!';
    }
}

window.useSkill = () => {
    if (currentBattle.hp <= 0 || currentBattle.skillCooldown > 0) return;
    const job = currentUserData?.job || '무직';
    const skill = SKILL_DATA[job];
    if (!skill) return alert("직업이 없어 스킬을 사용할 수 없습니다.");

    const power = currentUserData.power || 10;
    let totalDamage = 0;

    if (skill.hits === 'random') {
        const r = Math.random() * 100;
        const mult = r < 70 ? 1 + Math.random() : r < 90 ? 2 + Math.random() : r < 99 ? 3 + Math.random() : 4;
        totalDamage = Math.floor(power * mult);
    } else {
        skill.hits.forEach(mult => {
            const isCrit = Math.random() < skill.critChance;
            totalDamage += Math.floor(power * mult * (isCrit ? 2 : 1));
        });
    }

    currentBattle.hp = Math.max(0, currentBattle.hp - totalDamage);
    currentBattle.skillCooldown = skill.cooldown;

    const flash = $('hit-flash');
    flash.style.display = 'block';
    setTimeout(() => flash.style.display = 'none', 150);
    const img = $('boss-image');
    img.classList.add('shake');
    setTimeout(() => img.classList.remove('shake'), 200);

    updateBattleUI();
    updateSkillBtn();

    if (currentBattle.hp <= 0) {
        clearInterval(currentBattle.timer);
        finishBattle();
    }
};

function updateBattleUI() {
    const percent = (currentBattle.hp / currentBattle.maxHp) * 100;
    $('hp-gauge-fill').style.width = Math.max(0, percent) + "%";
    $('hp-text-display').textContent = `${Math.max(0, currentBattle.hp)} / ${currentBattle.maxHp}`;
}

// 전투 종료 및 보상 (서버 호출 필요)
async function finishBattle() {
    return callOnce('finishBattle', async () => {
        try {
            // 1. 서버의 던전 처리 함수 호출
            const processDungeonClear = httpsCallable(functions, 'processDungeonClear');
            const result = await processDungeonClear({
                floor: currentBattle.floor
            });

            const data = result.data;

            if (data.status === "success") {
                alert(`${currentBattle.floor}층 클리어! 💰 ${data.rewardGold}G 획득!`);
                // 2. 결과는 onSnapshot이 감지하여 currentUserData를 업데이트하므로
                // 우리는 화면만 이동시켜주면 됩니다.
                window.changeDungeonView('view-stage-select');
            } else {
                alert(data.message || "오류가 발생했습니다.");
                window.changeDungeonView('view-stage-select');
            }
        } catch (e) {
            console.error("던전 결과 처리 에러:", e);
            alert("서버 연결 실패: " + e.message);
            window.changeDungeonView('view-stage-select');
        }
    });
}

// [수정] 랭킹 렌더링 함수 내 버튼 부분
async function renderRanking() {
    const listDiv = $('ranking-list');
    if (!listDiv) return;
    listDiv.innerHTML = `
        <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
            <span>🏆 실시간 랭킹</span>
            <div style="display:flex; gap:5px;">
                <button onclick="window.changeRankType('xp')" class="btn-main ${currentRankType === 'xp' ? 'active' : ''}" style="width:55px; padding:6px; font-size:10px;">LV</button>
                <button onclick="window.changeRankType('power')" class="btn-main ${currentRankType === 'power' ? 'active' : ''}" style="width:65px; padding:6px; font-size:10px; background:#f87171; color:white;">ATK</button>
            </div>
        </div>
        <div id="rank-items-container"></div>`;

    // 데이터 쿼리 (power 기준으로 정렬)
    const q = query(collection(db, 'users'), orderBy(currentRankType, 'desc'), limit(10));
    onSnapshot(q, snap => {
        let h = '';
        let i = 1;
        snap.forEach(d => {
            const u = d.data();
            const info = getLevelInfo(u.xp || 0);
            const isMe = u.uid === auth.currentUser.uid;
            let rankDisplay = (i === 1) ? '🥇' : (i === 2) ? '🥈' : (i === 3) ? '🥉' : i;

            const val = currentRankType === 'xp' ?
                `Lv.${info.level}` :
                `${(u.power || 10).toLocaleString()} ATK`;

            const rankJobIcon = JOB_CLIENT_DATA[u.job || '무직']?.icon || '👤';
            h += `<div class="rank-item ${isMe ? 'rank-me' : ''}">
                    <div class="rank-num">${rankDisplay}</div>
                    <div class="rank-info">
                        <div class="rank-nick">${rankJobIcon} ${u.nick}</div>
                    </div>
                    <div class="rank-xp" style="color:${currentRankType === 'power' ? '#f87171' : '#a78bfa'}">${val}</div>
                </div>`;
            i++;
        });
        $('rank-items-container').innerHTML = h || '<p style="text-align:center; padding:20px; color:#555;">데이터가 없습니다.</p>';
    });
}

window.changeRankType = (type) => { currentRankType = type; renderRanking(); };

// ─── [보안 강화 액션 (Cloud Functions 호출)] ───
// 중복 클릭 방지 헬퍼 — 같은 key의 호출이 진행 중이면 무시
const _locks = {};
async function callOnce(key, fn) {
    if (_locks[key]) return;
    _locks[key] = true;
    try { return await fn(); }
    finally { _locks[key] = false; }
}

window.doAttend = () => callOnce('doAttend', async () => {
    try {
        const giveAttendanceReward = httpsCallable(functions, 'giveAttendanceReward');
        const result = await giveAttendanceReward();
        if (result.data.status === "success") alert(result.data.message);
    } catch (e) { alert("보상 지급 실패: " + e.message); }
});

window.doGamble = () => callOnce('doGamble', async () => {
    try {
        const playGamble = httpsCallable(functions, 'playGamble');
        const result = await playGamble();
        alert(result.data.message);
    } catch (e) { alert("갬블 실패: " + e.message); }
});

// ─── [경험치 던전 스킬 데미지 계산] ───
function calcXpSkillDamage(power, job) {
    const warriorJobs = ['전사'];
    const wizardJobs  = ['마법사'];
    const archerJobs  = ['궁수'];
    const thiefJobs   = ['도적'];
    const specialJobs = ['특수'];

    let damage = 0, skillName = '⚔️ 공격';
    const hitLog = [];

    if (warriorJobs.includes(job)) {
        skillName = '⚔️ 삼연격';
        const h1 = Math.floor(power * 1.0);
        damage += h1; hitLog.push(`1타 ${h1}`);
        if (Math.random() < 0.6) {
            const h2 = Math.floor(power * 1.2);
            damage += h2; hitLog.push(`2타 ${h2}`);
        } else { hitLog.push(`2타 빗나감`); }
        if (Math.random() < 0.3) {
            const h3 = Math.floor(power * 1.5);
            damage += h3; hitLog.push(`3타 ${h3}`);
        } else { hitLog.push(`3타 빗나감`); }

    } else if (wizardJobs.includes(job)) {
        skillName = '⚡ 체인라이트닝';
        const w1 = Math.floor(power * 1.5);
        damage += w1; hitLog.push(`1번 ${w1}`);
        if (Math.random() < 0.5) {
            const w2 = Math.floor(power * 0.75);
            damage += w2; hitLog.push(`2번 ${w2}`);
            if (Math.random() < 0.5) {
                const w3 = Math.floor(power * 0.4);
                damage += w3; hitLog.push(`3번 ${w3}`);
                if (Math.random() < 0.5) {
                    const w4 = Math.floor(power * 0.2);
                    damage += w4; hitLog.push(`4번 ${w4}`);
                } else { hitLog.push(`4번 실패`); }
            } else { hitLog.push(`3번 실패`); }
        } else { hitLog.push(`2번 실패`); }

    } else if (archerJobs.includes(job)) {
        skillName = '🏹 더블샷';
        const a1 = Math.floor(power * 1.0);
        const a2 = Math.floor(power * 1.0);
        damage += a1 + a2;
        hitLog.push(`1발 ${a1}`); hitLog.push(`2발 ${a2}`);

    } else if (thiefJobs.includes(job)) {
        skillName = '🥷 암습';
        damage = Math.floor(power * 2.0);
        hitLog.push(`${damage} 피해`);

    } else if (specialJobs.includes(job)) {
        const roll = Math.random();
        if (roll < 0.70)      { skillName = '💣 폭탄';     damage = Math.floor(power * (1.5 + Math.random() * 0.5)); }
        else if (roll < 0.90) { skillName = '💣 대폭발!';  damage = Math.floor(power * (2.5 + Math.random() * 0.5)); }
        else if (roll < 0.99) { skillName = '💣 초폭발!!'; damage = Math.floor(power * (4.0 + Math.random() * 1.0)); }
        else                  { skillName = '💣 자폭...';  damage = 0; }
        hitLog.push(damage > 0 ? `${damage} 폭발 데미지` : `0 데미지... 😵`);

    } else {
        damage = Math.floor(power * (1 + Math.random() * 0.5));
        hitLog.push(`${damage}`);
    }
    return { damage, skillName, hitLog };
}

// ─── [경험치 던전] ───
let xpBattle = null;
let xpCdInterval = null;

function renderXpStages() {
    const list = $('xp-stage-list');
    if (!list) return;
    if (xpCdInterval) { clearInterval(xpCdInterval); xpCdInterval = null; }

    function draw() {
        const cd = getXpCooldown();
        const ready = cd <= 0;
        const userLevel = getLevelInfo(currentUserData?.xp || 0).level;
        list.innerHTML = xpDungeonStages.map(stage => {
            const levelLocked = userLevel < (stage.minLevel || 1);
            const cardOpacity = (ready && !levelLocked) ? 1 : 0.5;
            return `
            <div class="card" style="margin-bottom:12px; opacity:${cardOpacity};">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div>
                        <div style="font-size:17px; font-weight:bold; color:${ready && !levelLocked ? '#a78bfa' : '#555'};">${stage.name}</div>
                        <div style="font-size:12px; color:#94a3b8; margin-top:4px;">⚔️ 몬스터 공격력 ${stage.atk} / ❤️ HP ${stage.hp}</div>
                        <div style="font-size:12px; color:#a78bfa; margin-top:2px;">보상: +${stage.reward} XP</div>
                        ${stage.minLevel > 1 ? `<div style="font-size:11px; color:${levelLocked ? '#ef4444' : '#22c55e'}; margin-top:2px;">🔒 레벨 ${stage.minLevel} 이상 입장 가능</div>` : ''}
                    </div>
                    <div style="text-align:right;">
                        ${levelLocked
                            ? `<button class="btn-main" disabled style="padding:10px 16px; font-size:14px;">🔒 Lv.${stage.minLevel}</button>`
                            : ready
                                ? `<button class="btn-main active" onclick="window.startXpBattle(${stage.level})" style="padding:10px 16px; font-size:14px; background:linear-gradient(135deg,#7c3aed,#a78bfa);">입장</button>`
                                : `<div style="font-size:13px; color:#f59e0b;" id="xp-cd-display">⏳ ${fmtCooldown(cd)}</div>`
                        }
                    </div>
                </div>
            </div>`;
        }).join('');
    }
    draw();

    // 1초마다 쿨타임 업데이트
    xpCdInterval = setInterval(() => {
        const cd = getXpCooldown();
        if (cd <= 0) { draw(); clearInterval(xpCdInterval); xpCdInterval = null; return; }
        // 카드 중 첫번째 쿨타임 텍스트만 업데이트 (전체가 같은 쿨타임)
        document.querySelectorAll('#xp-cd-display').forEach(el => {
            el.textContent = `⏳ ${fmtCooldown(cd)}`;
        });
    }, 1000);
}

window.startXpBattle = (level) => {
    const stage = xpDungeonStages.find(s => s.level === level);
    if (!stage) return;
    if (getXpCooldown() > 0) return alert("아직 쿨타임 중입니다.");
    const userLevel = getLevelInfo(currentUserData?.xp || 0).level;
    if (userLevel < (stage.minLevel || 1)) return alert(`레벨 ${stage.minLevel} 이상만 입장 가능합니다. (현재 레벨: ${userLevel})`);

    const playerHp = currentUserData.maxHp ?? currentUserData.hp ?? 100;
    const playerAtk = currentUserData.power ?? 10;

    xpBattle = {
        level,
        stage,
        monsterHp: stage.hp,
        monsterMaxHp: stage.hp,
        playerHp,
        playerMaxHp: playerHp,
        playerAtk,
        turnsLeft: stage.maxTurns,
        lock: false
    };

    $('xp-battle-title').textContent = stage.name;
    $('xp-boss-img').src = stage.img;
    $('xp-battle-log').textContent = '행동을 선택하세요!';
    updateXpBattleUI();
    window.changeDungeonView('view-xp-battle');
};

function updateXpBattleUI() {
    if (!xpBattle) return;
    const { monsterHp, monsterMaxHp, playerHp, playerMaxHp, turnsLeft, stage } = xpBattle;
    const mPct = Math.max(0, (monsterHp / monsterMaxHp) * 100);
    const pPct = Math.max(0, (playerHp / playerMaxHp) * 100);
    $('xp-monster-hp-fill').style.width = mPct + '%';
    $('xp-monster-hp-text').textContent = `${Math.max(0, monsterHp)} / ${monsterMaxHp}`;
    $('xp-player-hp-fill').style.width = pPct + '%';
    $('xp-player-hp-text').textContent = `${Math.max(0, playerHp)} / ${playerMaxHp}`;
    const turnsEl = $('xp-turns-left');
    if (turnsEl) {
        turnsEl.textContent = `남은 턴 ${turnsLeft} / ${stage.maxTurns}`;
        turnsEl.style.color = turnsLeft <= 3 ? '#ef4444' : '#f87171';
    }
}

window.xpBattleAction = async (playerAction) => {
    if (!xpBattle || xpBattle.lock) return;
    xpBattle.lock = true;

    // 버튼 비활성화
    const btns = $('xp-action-btns');
    btns.style.pointerEvents = 'none';

    const monsterAction = Math.random() < 0.5 ? 'attack' : 'defend';
    const { stage, playerAtk } = xpBattle;
    const job = currentUserData?.job || '무직';

    let dmgToMonster = 0;
    let dmgToPlayer = 0;
    let logMsg = '';

    if (playerAction === 'attack' && monsterAction === 'attack') {
        const { damage, skillName, hitLog } = calcXpSkillDamage(playerAtk, job);
        dmgToMonster = damage;
        dmgToPlayer = stage.atk;
        logMsg = `${skillName}: ${hitLog.join(' / ')}\n몬스터 반격 ${dmgToPlayer} 피해`;
    } else if (playerAction === 'attack' && monsterAction === 'defend') {
        const { skillName, hitLog } = calcXpSkillDamage(playerAtk, job);
        dmgToMonster = 0;
        dmgToPlayer = 0;
        logMsg = `🛡️ 막혔다! ${skillName}: ${hitLog.join(' / ')} — 방어됨`;
    } else if (playerAction === 'defend' && monsterAction === 'attack') {
        dmgToMonster = 0;
        dmgToPlayer = 0;
        const healAmt = Math.floor(xpBattle.playerMaxHp * 0.1);
        xpBattle.playerHp = Math.min(xpBattle.playerMaxHp, xpBattle.playerHp + healAmt);
        logMsg = `🛡️ 방어 성공! 공격을 막고 HP +${healAmt} 회복!`;
    } else {
        dmgToMonster = 0;
        dmgToPlayer = 0;
        logMsg = `🤝 서로 방어... 아무 일도 없었습니다.`;
    }

    xpBattle.monsterHp -= dmgToMonster;
    xpBattle.playerHp -= dmgToPlayer;
    xpBattle.turnsLeft--;
    $('xp-battle-log').textContent = logMsg;

    // 타격 이펙트
    if (dmgToMonster > 0) {
        const flash = $('xp-hit-flash');
        flash.style.transition = 'none';
        flash.style.opacity = '0.5';
        setTimeout(() => { flash.style.transition = 'opacity 0.3s'; flash.style.opacity = '0'; }, 50);
    }

    updateXpBattleUI();

    await new Promise(r => setTimeout(r, 600));

    // 승패 판정
    if (xpBattle.monsterHp <= 0) {
        $('xp-battle-log').textContent = '🎉 승리! 보상을 받는 중...';
        btns.style.display = 'none';
        try {
            const claimXpDungeonReward = httpsCallable(functions, 'claimXpDungeonReward');
            const result = await claimXpDungeonReward({ level: xpBattle.level });
            alert(`🎉 던전 클리어! +${result.data.xpReward} XP 획득!`);
        } catch (e) {
            alert('보상 지급 실패: ' + e.message);
        }
        xpBattle = null;
        window.changeDungeonView('view-lobby');
        btns.style.display = 'flex';
        btns.style.pointerEvents = 'auto';
        return;
    }

    if (xpBattle.playerHp <= 0) {
        $('xp-battle-log').textContent = '💀 패배... 다시 도전하세요.';
        btns.style.display = 'none';
        await new Promise(r => setTimeout(r, 1200));
        xpBattle = null;
        window.changeDungeonView('view-lobby');
        btns.style.display = 'flex';
        btns.style.pointerEvents = 'auto';
        return;
    }

    if (xpBattle.turnsLeft <= 0) {
        $('xp-battle-log').textContent = '⏰ 턴 초과! 처치에 실패했습니다.';
        btns.style.display = 'none';
        await new Promise(r => setTimeout(r, 1200));
        xpBattle = null;
        window.changeDungeonView('view-lobby');
        btns.style.display = 'flex';
        btns.style.pointerEvents = 'auto';
        return;
    }

    btns.style.pointerEvents = 'auto';
    xpBattle.lock = false;
};

window.xpBattleExit = () => {
    if (xpCdInterval) { clearInterval(xpCdInterval); xpCdInterval = null; }
    xpBattle = null;
    window.changeDungeonView('view-lobby');
};

window.addComment = async (postId) => {
    const input = $(`comment-input-${postId}`);
    const btn = $(`comment-btn-${postId}`);
    const c = input.value.trim();
    if (!c) return;
    if (btn.disabled) return;

    // 중복 클릭 방지 + 로딩 표시
    btn.disabled = true;
    btn.textContent = '...';

    try {
        const addCommentSecure = httpsCallable(functions, 'addCommentSecure');
        await addCommentSecure({ postId, content: c });
        input.value = '';
    } catch (e) {
        alert("댓글 작성 실패");
    } finally {
        btn.disabled = false;
        btn.textContent = '확인';
    }
};

// [app.js] 게시글 작성 함수 수정
window.writePost = async () => {
    const input = $('post-input');
    const btn = document.querySelector('[onclick="window.writePost()"]');
    const content = input.value.trim();

    if (!content) return alert("내용을 입력해주세요.");
    if (content.length < 2) return alert("최소 2자 이상 입력해주세요.");
    if (btn && btn.disabled) return;

    if (btn) { btn.disabled = true; btn.textContent = '등록 중...'; }

    try {
        const addPostSecure = httpsCallable(functions, 'addPostSecure');
        const result = await addPostSecure({ content });
        if (result.data.status === "success") input.value = '';
    } catch (e) {
        alert("작성 중 오류가 발생했습니다: " + e.message);
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '글 남기기'; }
    }
};

// [app.js]
window.deleteComment = (postId, commentId) => callOnce(`deleteComment_${commentId}`, async () => {
    if (!confirm("댓글을 삭제하시겠습니까?")) return;

    try {
        const deleteCommentSecure = httpsCallable(functions, 'deleteCommentSecure');
        const result = await deleteCommentSecure({ postId, commentId });

        if (result.data.status === "success") {
            // 성공 시 UI는 onSnapshot에 의해 자동으로 갱신됩니다.
        }
    } catch (e) {
        console.error("댓글 삭제 실패:", e);
        alert("삭제 중 오류가 발생했습니다.");
    }
});

// 게시글 삭제 함수
window.deletePost = (postId) => callOnce(`deletePost_${postId}`, async () => {
    if (!confirm("정말 이 게시글을 삭제하시겠습니까?\n달린 모든 댓글도 함께 삭제됩니다.")) return;

    try {
        const deletePostSecure = httpsCallable(functions, 'deletePostSecure');
        const result = await deletePostSecure({ postId });

        if (result.data.status === "success") {
            // 성공 시 알림이나 페이지 이동 로직 (onSnapshot이 있다면 자동 갱신됨)
            alert("삭제되었습니다.");
        }
    } catch (e) {
        console.error("게시글 삭제 실패:", e);
        alert("삭제 실패: " + e.message);
    }
});

// ─── [인증 감시 및 실시간 데이터 연동] ───
onAuthStateChanged(auth, (user) => {
    if (user) {
        showEl('auth-screen', false);
        showEl('main-screen', true);

        // getDoc 대신 onSnapshot을 써야 강화 결과가 실시간으로 화면에 뜹니다!
        onSnapshot(doc(db, 'users', user.uid), async (snap) => {
            if (snap.exists()) {
                currentUserData = snap.data();
                
                // [필드 강제 생성 로직]
                const weapon = currentUserData.equipment?.weapon;
                if (weapon && (!weapon.name || !weapon.img)) {
                    console.log("부족한 무기 필드 발견! 기본 데이터를 주입합니다.");
                    try {
                        // 서버 권한이 필요할 수 있으므로, 규칙이 막혀있다면 
                        // 이 부분은 그냥 app.js 렌더링에서만 처리하고 
                        // 나중에 '무기 획득' 시점에 제대로 넣어주는 게 좋습니다.
                        weapon.name = weapon.name || "기본검";
                        weapon.img = weapon.img || "img/weapon_img/기본검.png";
                    } catch (e) { console.error(e); }
                }
                if (!currentUserData.goldDungeon) {
                    console.log("기존 유저: 골드 던전 데이터를 생성합니다.");
                    currentUserData.goldDungeon = { topFloor: 1, lastClear: null };
                }
                renderHome();
                if ($('upgrade-section').style.display === 'block') renderUpgrade();
            }
        });
        listenNotifications();
    } else {
        showEl('auth-screen', true);
        showEl('main-screen', false);
    }
});

// 스테이지 리스트 렌더링
let goldCdInterval = null;
let currentGoldWorld = 1;

window.changeGoldWorld = (dir) => {
    const topFloor = currentUserData.goldDungeon?.topFloor || 1;
    const newWorld = currentGoldWorld + dir;
    if (newWorld < 1) return;
    if (newWorld === 2 && topFloor < 11) return alert('1-10을 클리어해야 2스테이지로 이동할 수 있습니다!');
    if (newWorld > 2) return;
    currentGoldWorld = newWorld;
    window.renderGoldStages();
};

// ─── [PVP] ───
function renderPvpLobby() {
    const content = $('pvp-lobby-content');
    if (!content || !currentUserData) return;
    const wins   = currentUserData.pvpWins   || 0;
    const losses = currentUserData.pvpLosses || 0;
    const total  = wins + losses;
    const winRate = total > 0 ? Math.round(wins / total * 100) : 0;

    content.innerHTML = `
        <div class="card" style="margin-bottom:12px; text-align:center;">
            <div class="card-title">📊 내 PVP 전적</div>
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px; margin-top:12px;">
                <div style="background:rgba(34,197,94,0.1); border:1px solid rgba(34,197,94,0.2); border-radius:10px; padding:14px 8px;">
                    <div style="font-family:'Black Han Sans'; font-size:28px; color:#22c55e;">${wins}</div>
                    <div style="font-size:11px; color:#94a3b8; margin-top:3px;">승</div>
                </div>
                <div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.2); border-radius:10px; padding:14px 8px;">
                    <div style="font-family:'Black Han Sans'; font-size:28px; color:#ef4444;">${losses}</div>
                    <div style="font-size:11px; color:#94a3b8; margin-top:3px;">패</div>
                </div>
                <div style="background:rgba(245,158,11,0.1); border:1px solid rgba(245,158,11,0.2); border-radius:10px; padding:14px 8px;">
                    <div style="font-family:'Black Han Sans'; font-size:28px; color:#f59e0b;">${winRate}%</div>
                    <div style="font-size:11px; color:#94a3b8; margin-top:3px;">승률</div>
                </div>
            </div>
        </div>

        <div class="card" style="margin-bottom:12px;">
            <div class="card-title">📋 규칙</div>
            <div style="font-size:12px; color:#94a3b8; line-height:2.0; margin-top:5px;">
                <div>💰 입장료 <span style="color:var(--gold);">100G</span> · 승리 시 <span style="color:var(--gold);">190G</span></div>
                <div>🤝 무승부 시 입장료 <span style="color:white;">전액 환불</span></div>
                <div>⚔️ 최대 <span style="color:white;">30턴</span> · 턴당 <span style="color:white;">5초</span> 제한</div>
                <div>🛡️ 방어구 시작 <span style="color:white;">3개</span> (최대 5개) — 공격 시 1개 충전</div>
                <div>⏰ 미입력 시 자동 공격 처리</div>
                <div>📊 30턴 후 HP% 높은 쪽 승리</div>
            </div>
        </div>

        <button class="btn-main active" onclick="window.joinPvpQueue()"
            style="background:linear-gradient(135deg,#f59e0b,#ef4444); font-size:16px; font-weight:bold; padding:18px; margin-bottom:20px;">
            ⚔️ 매칭 시작 (100G)
        </button>
    `;
}

let pvpMatchId = null;
let pvpUnsub = null;
let pvpTimerInterval = null;
let pvpActionSubmitted = false;
let pvpLastTurn = 0;

window.joinPvpQueue = () => callOnce('joinPvpQueue', async () => {
    window.changeDungeonView('view-pvp-queue');
    try {
        const fn = httpsCallable(functions, 'joinPvpQueue');
        const result = await fn();
        const data = result.data;
        if (data.status === 'matched') {
            startPvpBattle(data.matchId);
        } else {
            // 'waiting' or 'already_waiting' → 매치 생성 대기
            listenForPvpMatch(auth.currentUser.uid);
        }
    } catch (e) {
        alert('PVP 입장 실패: ' + e.message);
        window.changeDungeonView('view-lobby');
    }
});

function listenForPvpMatch(myUid) {
    if (pvpUnsub) pvpUnsub();
    // array-contains 단일 필드 쿼리 (복합 인덱스 불필요)
    const q = query(
        collection(db, 'pvpMatches'),
        where('uids', 'array-contains', myUid),
        limit(10)
    );
    pvpUnsub = onSnapshot(q, (snap) => {
        const activeMatch = snap.docs.find(d => d.data().status === 'active');
        if (activeMatch) {
            startPvpBattle(activeMatch.id);
        }
    });
}

function pvpBeforeUnload(e) {
    e.preventDefault();
    e.returnValue = '';
}

function startPvpBattle(matchId) {
    if (pvpUnsub) { pvpUnsub(); pvpUnsub = null; } // 대기열 리스너 정리
    pvpMatchId = matchId;
    pvpActionSubmitted = false;
    pvpLastTurn = 0;
    window.addEventListener('beforeunload', pvpBeforeUnload);
    window.changeDungeonView('view-pvp-battle');
    renderPvpBattle();
}

function endPvpBattle() {
    window.removeEventListener('beforeunload', pvpBeforeUnload);
}

function renderPvpBattle() {
    const content = $('pvp-battle-content');
    if (!content || !pvpMatchId) return;

    if (pvpUnsub) pvpUnsub();
    pvpUnsub = onSnapshot(doc(db, 'pvpMatches', pvpMatchId), (snap) => {
        if (!snap.exists()) return;
        const match = snap.data();
        const myUid = auth.currentUser?.uid;
        const isP1 = match.p1.uid === myUid;
        const me  = isP1 ? match.p1 : match.p2;
        const opp = isP1 ? match.p2 : match.p1;
        const isFinished = match.status === 'finished';

        // 새 턴 감지 → 타이머 + 제출 플래그 초기화
        if (!isFinished && match.turn !== pvpLastTurn) {
            pvpLastTurn = match.turn;
            pvpActionSubmitted = false;
            const deadline = match.turnDeadline?.toMillis ? match.turnDeadline.toMillis() : Date.now() + 5500;
            startPvpTimer(deadline);
        }
        if (isFinished && pvpTimerInterval) {
            clearInterval(pvpTimerInterval); pvpTimerInterval = null;
        }
        if (isFinished) {
            endPvpBattle();
        }

        const myHpPct  = Math.max(0, (me.hp  / me.maxHp)  * 100);
        const oppHpPct = Math.max(0, (opp.hp / opp.maxHp) * 100);
        const iWon   = match.winner === myUid;
        const isDraw = match.winner === 'draw';

        // 최근 로그 4줄 (최신순)
        const recentLog = (match.log || []).slice(-4).reverse();

        // 방어구 게이지 표시 (●●●○○)
        const shieldDots = (n) => '●'.repeat(n) + '○'.repeat(5 - n);

        content.innerHTML = `
            <div class="card" style="margin-bottom:12px; padding:18px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
                    <span style="font-family:'Black Han Sans'; font-size:16px; color:#f59e0b;">⚔️ PVP 결투</span>
                    <span style="font-size:12px; color:#94a3b8; background:rgba(0,0,0,0.3); padding:3px 10px; border-radius:10px;">턴 ${Math.min(match.turn, match.maxTurns)} / ${match.maxTurns}</span>
                </div>

                <!-- 상대 HP -->
                <div style="margin-bottom:12px;">
                    <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:5px;">
                        <span style="color:#ef4444; font-weight:bold;">👤 ${opp.nick} <span style="color:#555; font-size:10px;">(상대)</span></span>
                        <span style="color:#ef4444;">${opp.hp} / ${opp.maxHp}</span>
                    </div>
                    <div style="background:#1a1a2e; height:14px; border-radius:7px; overflow:hidden; border:1px solid #2d2d4a;">
                        <div style="background:linear-gradient(90deg,#ef4444,#dc2626); width:${oppHpPct}%; height:100%; transition:width 0.4s;"></div>
                    </div>
                </div>

                <!-- 내 HP -->
                <div style="margin-bottom:16px;">
                    <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:5px;">
                        <span style="color:#22c55e; font-weight:bold;">🧑 ${me.nick} <span style="color:#555; font-size:10px;">(나)</span></span>
                        <span style="color:#22c55e;">${me.hp} / ${me.maxHp}</span>
                    </div>
                    <div style="background:#1a1a2e; height:14px; border-radius:7px; overflow:hidden; border:1px solid #2d2d4a;">
                        <div style="background:linear-gradient(90deg,#22c55e,#16a34a); width:${myHpPct}%; height:100%; transition:width 0.4s;"></div>
                    </div>
                </div>

                <!-- 전투 로그 -->
                <div style="background:rgba(0,0,0,0.35); border-radius:10px; padding:10px 12px; margin-bottom:16px; min-height:68px; font-size:11px; color:#94a3b8; line-height:1.7; border:1px solid #1a1a2e;">
                    ${recentLog.map(l => `<div>${l}</div>`).join('') || '<div style="color:#3d3d5a;">전투 시작!</div>'}
                </div>

                ${isFinished ? `
                    <div style="text-align:center; padding:8px 0;">
                        <div style="font-family:'Black Han Sans'; font-size:26px; margin-bottom:14px; color:${iWon ? '#f59e0b' : isDraw ? '#94a3b8' : '#ef4444'};">
                            ${iWon ? '🏆 승리! +190G' : isDraw ? '🤝 무승부 (100G 환불)' : '💀 패배'}
                        </div>
                        <button class="btn-main active" onclick="window.changeDungeonView('view-lobby')" style="background:linear-gradient(135deg,#7c3aed,#6d28d9);">로비로 돌아가기</button>
                    </div>
                ` : `
                    <!-- 타이머 -->
                    <div style="text-align:center; margin-bottom:14px;">
                        <span id="pvp-timer" style="font-family:'Black Han Sans'; font-size:36px; color:#f59e0b; transition:color 0.2s;">5초</span>
                    </div>

                    <!-- 액션 버튼 -->
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                        <button class="btn-main active" onclick="window.doPvpAction('attack')"
                            style="background:linear-gradient(135deg,#ef4444,#dc2626); padding:18px; font-size:17px; font-weight:bold;"
                            ${pvpActionSubmitted ? 'disabled' : ''}>
                            ⚔️ 공격
                        </button>
                        <button class="btn-main active" onclick="window.doPvpAction('defend')"
                            style="background:${me.shields > 0 ? 'linear-gradient(135deg,#3b82f6,#2563eb)' : '#1a1a2e'}; padding:18px; font-size:17px; font-weight:bold; color:${me.shields > 0 ? 'white' : '#555'};"
                            ${pvpActionSubmitted || me.shields === 0 ? 'disabled' : ''}>
                            🛡️ 방어<br><span style="font-size:13px; letter-spacing:1px;">${shieldDots(me.shields)}</span>
                        </button>
                    </div>
                    <button class="btn-main" onclick="window.doPvpForfeit()"
                        style="background:#1a1a2e; color:#4b5563; font-size:12px; padding:8px; border:1px solid #2d2d4a;">
                        🏳️ 기권 (상대 190G 획득)
                    </button>
                `}
            </div>
        `;
    });
}

function startPvpTimer(deadlineMs) {
    if (pvpTimerInterval) clearInterval(pvpTimerInterval);
    pvpTimerInterval = setInterval(() => {
        const rem = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
        const el = $('pvp-timer');
        if (el && !pvpActionSubmitted) {
            el.textContent = rem + '초';
            el.style.color = rem <= 2 ? '#ef4444' : '#f59e0b';
        }
        if (rem <= 0) {
            clearInterval(pvpTimerInterval); pvpTimerInterval = null;
            if (!pvpActionSubmitted && pvpMatchId) {
                pvpActionSubmitted = true;
                // 타임아웃 → 자동 공격
                const fn = httpsCallable(functions, 'submitPvpAction');
                fn({ matchId: pvpMatchId, action: 'attack' }).catch(() => {});
            }
        }
    }, 200);
}

window.doPvpAction = (action) => callOnce('pvpAction', async () => {
    if (pvpActionSubmitted || !pvpMatchId) return;
    pvpActionSubmitted = true;
    const el = $('pvp-timer');
    if (el) { el.textContent = '✅'; el.style.color = '#22c55e'; }
    try {
        const fn = httpsCallable(functions, 'submitPvpAction');
        await fn({ matchId: pvpMatchId, action });
    } catch (e) {
        pvpActionSubmitted = false;
        alert('오류: ' + e.message);
    }
});

window.doPvpForfeit = () => callOnce('pvpForfeit', async () => {
    if (!confirm('정말 기권하시겠습니까?\n상대방이 승리하며 190G를 획득합니다.')) return;
    try {
        const fn = httpsCallable(functions, 'forfeitPvp');
        await fn({ matchId: pvpMatchId });
    } catch (e) {
        alert('기권 처리 실패: ' + e.message);
    }
});

window.cancelPvpQueue = () => callOnce('cancelPvpQueue', async () => {
    try {
        const fn = httpsCallable(functions, 'cancelPvpQueue');
        await fn();
    } catch (e) { /* 취소 실패 무시 */ }
    window.changeDungeonView('view-lobby');
});

window.renderGoldStages = () => {
    const listEl = $('gold-stage-list');
    const topFloor = currentUserData.goldDungeon?.topFloor || 1;
    if (!listEl) return;
    if (goldCdInterval) { clearInterval(goldCdInterval); goldCdInterval = null; }

    // 진행도에 따라 기본 월드 결정
    if (topFloor > 10 && currentGoldWorld === 1) currentGoldWorld = 2;

    // 월드 네비 버튼 업데이트
    const prevBtn = $('world-prev-btn');
    const nextBtn = $('world-next-btn');
    const worldLabel = $('world-label');
    if (prevBtn) {
        prevBtn.disabled = currentGoldWorld === 1;
        prevBtn.style.opacity = currentGoldWorld === 1 ? '0.3' : '1';
    }
    if (nextBtn) {
        nextBtn.disabled = topFloor < 11;
        nextBtn.style.opacity = topFloor < 11 ? '0.3' : '1';
    }
    if (worldLabel) worldLabel.textContent = `${currentGoldWorld} 스테이지`;

    const worldStages = goldDungeonStages.filter(s => s.world === currentGoldWorld);

    function draw() {
        const cd = getGoldCooldown();
        const ready = cd <= 0;
        listEl.innerHTML = worldStages.map(s => {
            const isLocked = s.floor > topFloor;
            return `
                <div class="card" style="display:flex; justify-content:space-between; align-items:center; opacity:${isLocked ? 0.5 : 1}; margin:10px 15px;">
                    <div>
                        <b style="color:white;">${s.name}</b>
                        <div style="font-size:11px; color:var(--gold);">보상: ${s.reward}G</div>
                    </div>
                    <div>
                        ${isLocked
                            ? `<button class="btn-main" disabled style="width:auto; padding:5px 12px; font-size:12px;">🔒</button>`
                            : ready
                                ? `<button class="btn-main active" style="width:auto; padding:5px 12px; font-size:12px;" onclick="window.startBattle(${s.floor})">도전</button>`
                                : `<div style="font-size:12px; color:#f59e0b;" id="gold-cd-display">⏳ ${fmtCooldown(cd)}</div>`
                        }
                    </div>
                </div>`;
        }).join('');
    }
    draw();

    goldCdInterval = setInterval(() => {
        const cd = getGoldCooldown();
        if (cd <= 0) { draw(); clearInterval(goldCdInterval); goldCdInterval = null; return; }
        document.querySelectorAll('#gold-cd-display').forEach(el => {
            el.textContent = `⏳ ${fmtCooldown(cd)}`;
        });
    }, 1000);
};