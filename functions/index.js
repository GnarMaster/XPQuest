const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { onSchedule } = require("firebase-functions/v2/scheduler");


// 1. 서버 권한 초기화
if (admin.apps.length === 0) {
    admin.initializeApp();
}

const db = getFirestore();

// ─── [직업 데이터] ───
const JOB_DATA = {
    '전사': { atkBonus: 5 },
    '마법사': { atkBonus: 5 },
    '궁수': { atkBonus: 5 },
    '도적': { atkBonus: 5 },
    '특수': { atkBonus: 5 },
};

function getLevelInfoServer(totalXp) {
    let level = 1, nextLevelXp = 100, accumulatedXp = 0;
    while (totalXp >= accumulatedXp + nextLevelXp) {
        accumulatedXp += nextLevelXp;
        level++;
        nextLevelXp = (level % 5 === 0) ? Math.floor(nextLevelXp * 1.7) : Math.floor(nextLevelXp * 1.1);
    }
    return { level };
}

// 공격력 계산: 기본10 + 레벨 + 무기강화보너스 + 직업보너스
function calcPower(level, weaponBonusAtk, jobAtkBonus) {
    return 10 + (level || 1) + (weaponBonusAtk || 0) + (jobAtkBonus || 0);
}

// ─── [공통 보상 지급 함수] ───
// xp/gold/extra 필드를 한 번의 DB 쓰기로 처리하고 power 자동 갱신
async function grantRewards(uid, { xp = 0, gold = 0, extra = {} } = {}) {
    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data() || {};

    const prevXp = userData.xp || 0;
    const newXp = prevXp + xp;
    const { level: prevLevel } = getLevelInfoServer(prevXp);
    const { level: newLevel } = getLevelInfoServer(newXp);
    const weaponBonusAtk = userData.equipment?.weapon?.bonusAtk || 0;
    const jobAtkBonus = userData.jobAtkBonus || 0;

    const update = { ...extra };
    if (xp > 0) {
        update.xp = FieldValue.increment(xp);
        update.power = calcPower(newLevel, weaponBonusAtk, jobAtkBonus);
    }
    if (gold > 0) update.gold = FieldValue.increment(gold);

    await userRef.update(update);
    return { prevLevel, newLevel, leveledUp: newLevel > prevLevel };
}


// 골드 던전 보상 테이블 (서버 검증용 — 스테이지 전체 데이터는 public/stageData.js 참조)
const STAGE_REWARDS = {
     1: 40,   2: 80,   3: 120,  4: 160,  5: 200,
     6: 240,  7: 280,  8: 320,  9: 400,  10: 500,
    11: 600, 12: 640,  13: 680, 14: 720,  15: 800,
    16: 840, 17: 880,  18: 920, 19: 960,  20: 1100
};
const MAX_GOLD_FLOOR = 20;


// ─── [0. 직업 선택 함수] ───
exports.changeJob = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const uid = request.auth.uid;
    const { jobName } = request.data;
    const userRef = db.collection("users").doc(uid);

    const userSnap = await userRef.get();
    const userData = userSnap.data();

    const jobInfo = JOB_DATA[jobName];
    if (!jobInfo) throw new HttpsError("invalid-argument", "존재하지 않는 직업입니다.");

    const { level } = getLevelInfoServer(userData.xp || 0);
    const currentJob = userData.job || '무직';

    if (level < 5) throw new HttpsError("failed-precondition", "레벨 5 이상이어야 합니다.");
    if (currentJob !== '무직') throw new HttpsError("failed-precondition", "이미 직업이 있습니다.");

    const weaponBonusAtk = userData.equipment?.weapon?.bonusAtk || 0;
    const newJobAtkBonus = jobInfo.atkBonus;

    await userRef.update({
        job: jobName,
        jobAtkBonus: newJobAtkBonus,
        power: calcPower(level, weaponBonusAtk, newJobAtkBonus)
    });

    return { status: "success", jobName };
});

// ─── [1. 출석 보상 함수] ───
exports.giveAttendanceReward = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);

    try {
        await grantRewards(uid, {
            xp: 50,
            gold: 10,
            extra: {
                lastAttend: new Date().toISOString().split('T')[0],
                streak: FieldValue.increment(1)
            }
        });
        return { status: "success", message: "일일 보상(50XP / 10G)이 지급되었습니다!" };
    } catch (error) {
        logger.error("출석 오류:", error);
        throw new HttpsError("internal", "보상 지급 중 오류 발생");
    }
});

// ─── [2. 갬블 서버 로직 (조작 방지)] ───
exports.playGamble = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);

    try {
        const userSnap = await userRef.get();
        const userData = userSnap.data();

        if (!userData || userData.gold < 100) {
            throw new HttpsError("failed-precondition", "골드가 부족합니다! (최소 100G 필요)");
        }

        // 서버에서 확률 계산 (유저가 개입 불가)
        const r = Math.random() * 100;
        let win = 0;
        if (r >= 95) win = 500;      // 5% 확률
        else if (r >= 80) win = 200; // 15% 확률
        else if (r >= 65) win = 100; // 15% 확률
        else if (r >= 25) win = 50;  // 40% 확률
        else win = 0;                // 25% 확률 (꽝)

        await userRef.update({
            gold: FieldValue.increment(win - 100) // 참가비 100G 차감 후 당첨금 합산
        });

        return { status: "success", message: `🎰 결과: ${win}G 당첨! (참가비 100G 차감)` };
    } catch (error) {
        logger.error("갬블 오류:", error);
        throw new HttpsError("internal", "갬블 처리 중 오류 발생");
    }
});

// ─── [3. 알림 읽음 처리] ───
exports.readNotification = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const { notiId } = request.data;
    const uid = request.auth.uid;

    try {
        await db.collection("users").doc(uid)
            .collection("notifications").doc(notiId)
            .update({ isRead: true });
        return { status: "success" };
    } catch (error) {
        throw new HttpsError("internal", "알림 업데이트 실패");
    }
});
// [functions/index.js] 에 추가
exports.addPostSecure = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const { content } = request.data;
    const uid = request.auth.uid;

    try {
        const userSnap = await db.collection("users").doc(uid).get();
        const userData = userSnap.data();

        const postRef = db.collection("posts").doc();
        await postRef.set({
            uid: uid,
            nick: userData.nick, // 서버에서 유저 닉네임을 직접 가져옴
            content: content,
            commentCount: 0,
            createdAt: FieldValue.serverTimestamp(),
            date: new Date().toISOString().split('T')[0]
        });

        return { status: "success" };
    } catch (error) {
        throw new HttpsError("internal", "게시글 작성 중 오류 발생");
    }
});
// ─── [4. 댓글 작성 보안 함수] ───
// 댓글 작성 시 자동으로 원문 작성자에게 알림까지 보내주는 로직
exports.addCommentSecure = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const { postId, content } = request.data;
    const uid = request.auth.uid;

    try {
        const userSnap = await db.collection("users").doc(uid).get();
        const postRef = db.collection("posts").doc(postId);
        const postSnap = await postRef.get();
        const postData = postSnap.data();

        // 1. 댓글 추가
        await postRef.collection("comments").add({
            uid: uid,
            nick: userSnap.data().nick,
            content: content,
            createdAt: FieldValue.serverTimestamp()
        });

        // 2. 게시글 댓글 수 증가
        await postRef.update({ commentCount: FieldValue.increment(1) });

        // 3. 작성자가 본인이 아닐 경우 알림 발송
        if (postData.uid !== uid) {
            await db.collection("users").doc(postData.uid).collection("notifications").add({
                fromNick: userSnap.data().nick,
                postContent: postData.content,
                postId: postId,
                isRead: false,
                createdAt: FieldValue.serverTimestamp()
            });
        }

        return { status: "success" };
    } catch (error) {
        throw new HttpsError("internal", "댓글 처리 중 오류");
    }
});
// 댓글 삭제
exports.deleteCommentSecure = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const { postId, commentId } = request.data;
    const uid = request.auth.uid;

    try {
        const postRef = db.collection("posts").doc(postId);
        const commentRef = postRef.collection("comments").doc(commentId);
        
        const commentSnap = await commentRef.get();

        // 1. 검증: 댓글 존재 여부 및 작성자 확인
        if (!commentSnap.exists) throw new HttpsError("not-found", "삭제할 댓글이 없습니다.");
        if (commentSnap.data().uid !== uid) throw new HttpsError("permission-denied", "본인의 댓글만 삭제할 수 있습니다.");

        // 2. 댓글 삭제 실행
        await commentRef.delete();

        // 3. [핵심] 남은 댓글 개수를 직접 카운트
        const remainingCommentsSnap = await postRef.collection("comments").get();
        const currentCommentCount = remainingCommentsSnap.size; // 실제 문서 개수 추출

        // 4. 게시글의 commentCount 필드를 실제 개수로 업데이트
        await postRef.update({ 
            commentCount: currentCommentCount 
        });

        return { 
            status: "success", 
            message: "댓글이 삭제되었으며 숫자가 동기화되었습니다.",
            count: currentCommentCount 
        };
    } catch (error) {
        logger.error("댓글 삭제 오류:", error);
        throw new HttpsError("internal", error.message);
    }
});

// 게시글 삭제 함수
exports.deletePostSecure = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const { postId } = request.data;
    const uid = request.auth.uid;

    try {
        const postRef = db.collection("posts").doc(postId);
        const postSnap = await postRef.get();

        // 1. 검증: 게시글 존재 여부 및 작성자 확인
        if (!postSnap.exists) throw new HttpsError("not-found", "삭제할 게시글이 없습니다.");
        if (postSnap.data().uid !== uid) throw new HttpsError("permission-denied", "본인의 글만 삭제할 수 있습니다.");

        const batch = db.batch();

        // 2. 하위 댓글(comments) 컬렉션의 모든 문서 가져오기
        const commentsSnap = await postRef.collection("comments").get();
        commentsSnap.forEach((doc) => {
            batch.delete(doc.ref); // 모든 댓글 삭제 예약
        });

        // 3. 게시글 본문 삭제 예약
        batch.delete(postRef);

        // 4. 일괄 실행 (Atomic Operation)
        await batch.commit();

        return { 
            status: "success", 
            message: "게시글과 모든 댓글이 안전하게 삭제되었습니다." 
        };
    } catch (error) {
        logger.error("게시글 삭제 오류:", error);
        throw new HttpsError("internal", error.message);
    }
});



// ─── [5. 친구 수락 보안 함수] ───
exports.acceptFriendRequest = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const { rid, fUid } = request.data;
    const myUid = request.auth.uid;

    try {
        const batch = db.batch();
        batch.update(db.collection("users").doc(myUid), { friends: FieldValue.arrayUnion(fUid) });
        batch.update(db.collection("users").doc(fUid), { friends: FieldValue.arrayUnion(myUid) });
        batch.delete(db.collection("friendRequests").doc(rid));

        await batch.commit();
        return { status: "success" };
    } catch (error) {
        throw new HttpsError("internal", "친구 수락 처리 실패");
    }
});

// [무기 강화 보안 함수]
exports.upgradeWeapon = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);

    try {
        const userSnap = await userRef.get();
        const userData = userSnap.data();

        // 1. 기본 장비 정보 가져오기 (없으면 0레벨 시작)
        const eq = userData.equipment || {};
        const weapon = eq.weapon || { level: 0, failStack: 0, bonusAtk: 0 };

        if (weapon.level >= 15) throw new HttpsError("out-of-range", "이미 최대 강화 단계입니다.");

        // 2. 비용 계산 (100 * 1.4^level)
        const cost = Math.floor(100 * Math.pow(1.4, weapon.level));
        if (userData.gold < cost) throw new HttpsError("failed-precondition", `골드가 부족합니다. (필요: ${cost}G)`);

        // 3. 확률 및 천장 설정
        const currentProb = 75 - (weapon.level * 5); // 75% 시작, -5%씩 하락
        const maxPity = 7 + weapon.level;          // 7회 시작, +1회씩 증가

        const isPitySuccess = (weapon.failStack + 1) >= maxPity; // 천장 도달 여부
        const isRandomSuccess = (Math.random() * 100) < currentProb; // 확률 주사위

        const isSuccess = isPitySuccess || isRandomSuccess;

        // 4. 결과에 따른 수치 계산 (공격력 표 반영)
        let nextLevel = weapon.level;
        let nextFailStack = weapon.failStack;
        let nextBonusAtk = weapon.bonusAtk;

        if (isSuccess) {
            nextLevel++;
            nextFailStack = 0; // 성공 시 스택 초기화

            // 단계별 공격력 로직 (기획안 반영)
            if (nextLevel <= 5) {
                // 1~5강 구간: 기본 +2씩, 5강 달성 시 보너스 포함 총 20
                nextBonusAtk = (nextLevel === 5) ? 20 : nextBonusAtk + 2;
            }
            else if (nextLevel <= 10) {
                // 6~10강 구간: 기본 +4씩, 10강 달성 시 보너스 포함 총 50
                nextBonusAtk = (nextLevel === 10) ? 60 : nextBonusAtk + 4;
            }
            else if (nextLevel <= 15) {
                // 11~15강 구간: 기본 +8씩, 15강 달성 시 보너스 포함 총 140
                nextBonusAtk = (nextLevel === 15) ? 140 : nextBonusAtk + 8;
            }
        } else {
            nextFailStack++; // 실패 시 스택 쌓임
        }

        // 5. DB 업데이트
        const { level: currentLevel } = getLevelInfoServer(userData.xp || 0);
        await userRef.update({
            gold: FieldValue.increment(-cost),
            power: calcPower(currentLevel, nextBonusAtk, userData.jobAtkBonus || 0),
            "equipment.weapon": {
                level: nextLevel,
                failStack: nextFailStack,
                bonusAtk: nextBonusAtk,
                // [추가] 기존 유저에게 name과 img가 없으면 기본값을 영구 저장
                name: weapon.name || "기본검",
                img: weapon.img || "img/weapon_img/기본검.png"
            }
        });

        return {
            status: "success",
            isSuccess: isSuccess,
            message: isSuccess ? `✨ 강화 성공! (+${nextLevel})` : `💀 강화 실패... (천장 스택: ${nextFailStack}/${maxPity})`,
            level: nextLevel
        };

    } catch (error) {
        logger.error("강화 에러:", error);
        throw new HttpsError("internal", error.message);
    }
});

// ─── [상점: 아이템 구매] ───
const SHOP_ITEMS = {
    'armor': { name: '천갑옷', price: 100, img: 'img/armor_img/천갑옷.png' },
};

// ─── [전직 변경권] ───
exports.resetJob = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data();

    if ((userData.gold || 0) < 1000)
        throw new HttpsError("failed-precondition", "골드가 부족합니다. (1000G 필요)");
    if (!userData.job || userData.job === '무직')
        throw new HttpsError("failed-precondition", "이미 무직 상태입니다.");

    const weaponBonusAtk = userData.equipment?.weapon?.bonusAtk || 0;
    const { level: resetLevel } = getLevelInfoServer(userData.xp || 0);

    await userRef.update({
        gold: FieldValue.increment(-1000),
        job: '무직',
        jobAtkBonus: 0,
        power: calcPower(resetLevel, weaponBonusAtk, 0)
    });

    return { status: "success", message: "✅ 직업이 초기화되었습니다. 다시 전직할 수 있습니다!" };
});

exports.buyItem = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const { itemType } = request.data;

    const item = SHOP_ITEMS[itemType];
    if (!item) throw new HttpsError("invalid-argument", "존재하지 않는 아이템입니다.");

    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data();

    if ((userData.gold || 0) < item.price)
        throw new HttpsError("failed-precondition", "골드가 부족합니다.");
    if (userData.equipment?.[itemType])
        throw new HttpsError("already-exists", "이미 보유 중인 아이템입니다.");

    await userRef.update({
        gold: FieldValue.increment(-item.price),
        [`equipment.${itemType}`]: { level: 0, failStack: 0, bonusHp: 100, name: item.name, img: item.img },
        maxHp: 200,
        hp: 200
    });
    return { status: "success", message: `${item.name}을(를) 구매했습니다! 최대 HP 200으로 증가!` };
});

// ─── [방어구 강화] ───
exports.upgradeArmor = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data();

    const armor = userData.equipment?.armor;
    if (!armor) throw new HttpsError("not-found", "방어구가 없습니다.");
    if (armor.level >= 15) throw new HttpsError("failed-precondition", "최대 강화 레벨입니다.");

    const level = armor.level || 0;
    const failStack = armor.failStack || 0;
    const maxPity = 7 + level;
    const cost = Math.floor(100 * Math.pow(1.4, level));

    if ((userData.gold || 0) < cost)
        throw new HttpsError("failed-precondition", "골드가 부족합니다.");

    const successRate = failStack >= maxPity ? 100 : Math.max(5, 75 - level * 5);
    const isSuccess = Math.random() * 100 < successRate;
    const updates = { gold: FieldValue.increment(-cost) };

    if (isSuccess) {
        const newLevel = level + 1;
        const newBonusHp = 100 + newLevel * 10;  // 기본 100 + 레벨당 10
        const newMaxHp = 100 + newBonusHp;        // 기본 체력 100 + 방어구 보너스
        updates['equipment.armor.level'] = newLevel;
        updates['equipment.armor.failStack'] = 0;
        updates['equipment.armor.bonusHp'] = newBonusHp;
        updates['maxHp'] = newMaxHp;
        updates['hp'] = newMaxHp;
        await userRef.update(updates);
        return { status: "success", message: `✅ 강화 성공! 천갑옷 +${newLevel} (최대 HP ${newMaxHp})` };
    } else {
        const nextStack = Math.min(failStack + 1, maxPity);
        updates['equipment.armor.failStack'] = nextStack;
        await userRef.update(updates);
        return { status: "success", message: `❌ 강화 실패... (천장 ${nextStack} / ${maxPity})` };
    }
});

// ─── [골드 던전 클리어 보상] ───
exports.processDungeonClear = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const uid = request.auth.uid;
    const { floor } = request.data;
    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data();

    if (!userData) throw new HttpsError("not-found", "유저 데이터가 없습니다.");

    // goldDungeon 없으면 초기화
    if (!userData.goldDungeon) {
        await userRef.update({ goldDungeon: { topFloor: 1, lastClear: null } });
        userData.goldDungeon = { topFloor: 1, lastClear: null };
    }

    // 10분 쿨타임 확인
    const lastClear = userData.goldDungeon.lastClear;
    if (lastClear) {
        const elapsed = (Date.now() - lastClear.toMillis()) / 1000;
        if (elapsed < 600) {
            const rem = Math.ceil(600 - elapsed);
            const m = Math.floor(rem / 60), s = rem % 60;
            throw new HttpsError("failed-precondition", `쿨타임 중입니다. (${m}분 ${s}초 남음)`);
        }
    }

    // 잠긴 층 진입 차단
    const topFloor = userData.goldDungeon.topFloor || 1;
    if (floor < 1 || floor > MAX_GOLD_FLOOR) throw new HttpsError("invalid-argument", "존재하지 않는 층입니다.");
    if (floor > topFloor) throw new HttpsError("failed-precondition", "아직 열리지 않은 층입니다.");

    // 보상 계산
    const rewardGold = STAGE_REWARDS[floor] || floor * 50;

    // 다음 층 해금 (최대층 초과 방지)
    const newTopFloor = (floor === topFloor && topFloor < MAX_GOLD_FLOOR) ? topFloor + 1 : topFloor;

    await userRef.update({
        gold: FieldValue.increment(rewardGold),
        "goldDungeon.topFloor": newTopFloor,
        "goldDungeon.lastClear": admin.firestore.Timestamp.now()
    });

    return { status: "success", rewardGold, nextFloor: newTopFloor };
});


// ─── [마이그레이션: goldDungeon 없는 유저 일괄 추가] ───
exports.migrateGoldDungeon = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const usersSnap = await db.collection("users").get();
    const batch = db.batch();
    let count = 0;

    usersSnap.forEach(doc => {
        const data = doc.data();
        if (!data.goldDungeon) {
            batch.update(doc.ref, {
                goldDungeon: { topFloor: 1, lastClear: null }
            });
            count++;
        }
    });

    if (count > 0) await batch.commit();
    return { status: "success", updated: count };
});

// ─── [스킬 데미지 계산] ───
function calcSkillDamage(power, job) {
    const warriorJobs = ['전사'];
    const wizardJobs  = ['마법사'];
    const archerJobs  = ['궁수'];
    const thiefJobs   = ['도적'];
    const specialJobs = ['특수'];

    let damage = 0;
    let bonusGold = 0;
    let skillName = '⚔️ 공격';
    const hitLog = [];

    if (warriorJobs.includes(job)) {
        skillName = '⚔️ 삼연격';
        const h1 = Math.floor(power * 1.0);
        damage += h1;
        hitLog.push(`1타 ${h1}`);
        if (Math.random() < 0.6) {
            const h2 = Math.floor(power * 1.2);
            damage += h2;
            hitLog.push(`2타 ${h2}`);
        } else { hitLog.push(`2타 빗나감`); }
        if (Math.random() < 0.3) {
            const h3 = Math.floor(power * 1.5);
            damage += h3;
            hitLog.push(`3타 ${h3}`);
        } else { hitLog.push(`3타 빗나감`); }

    } else if (wizardJobs.includes(job)) {
        skillName = '⚡ 체인라이트닝';
        const w1 = Math.floor(power * 1.5);
        damage += w1;
        hitLog.push(`1번 ${w1}`);
        if (Math.random() < 0.5) {
            const w2 = Math.floor(power * 0.75);
            damage += w2;
            hitLog.push(`2번 ${w2}`);
            if (Math.random() < 0.5) {
                const w3 = Math.floor(power * 0.4);
                damage += w3;
                hitLog.push(`3번 ${w3}`);
                if (Math.random() < 0.5) {
                    const w4 = Math.floor(power * 0.2);
                    damage += w4;
                    hitLog.push(`4번 ${w4}`);
                } else { hitLog.push(`4번 차단`); }
            } else { hitLog.push(`3번 차단`); }
        } else { hitLog.push(`2번 차단`); }

    } else if (archerJobs.includes(job)) {
        skillName = '🏹 더블샷';
        const a1 = Math.floor(power * 1.0);
        const a2 = Math.floor(power * 1.0);
        damage += a1 + a2;
        hitLog.push(`1발 ${a1}`);
        hitLog.push(`2발 ${a2}`);

    } else if (thiefJobs.includes(job)) {
        skillName = '🥷 암습';
        const roll = Math.random();
        const mult = roll < 0.7 ? 1.3 : roll < 0.9 ? 1.8 : 2.5;
        damage = Math.floor(power * mult);
        bonusGold = Math.floor(damage * 0.5);
        hitLog.push(`${damage} 피해 (+${bonusGold}G 스틸!)`);

    } else if (specialJobs.includes(job)) {
        const roll = Math.random();
        if (roll < 0.70) {
            skillName = '💣 폭탄';
            damage = Math.floor(power * (1.5 + Math.random() * 0.5));
        } else if (roll < 0.90) {
            skillName = '💣 대폭발!';
            damage = Math.floor(power * (2.5 + Math.random() * 0.5));
        } else if (roll < 0.99) {
            skillName = '💣 초폭발!!';
            damage = Math.floor(power * (4.0 + Math.random() * 1.0));
        } else {
            skillName = '💣 자폭...';
            damage = 0;
        }
        hitLog.push(damage > 0 ? `${damage} 폭발 데미지` : `0 데미지... 😵`);

    } else {
        // 무직: 기본 공격
        damage = Math.floor(power * (1 + Math.random() * 0.5));
        hitLog.push(`${damage}`);
    }

    return { damage: Math.floor(damage), bonusGold, skillName, hitLog };
}

// ─── [월드 보스 공격] ───
exports.attackWorldBoss = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);
    const bossRef = db.collection("worldBoss").doc("current");

    const [userSnap, bossSnap] = await Promise.all([userRef.get(), bossRef.get()]);

    if (!bossSnap.exists) throw new HttpsError("not-found", "현재 활성화된 월드 보스가 없습니다.");

    const bossData = bossSnap.data();
    const userData = userSnap.data();

    if (bossData.status !== 'alive') throw new HttpsError("failed-precondition", "보스가 이미 처치되었습니다.");

    // 쿨타임 확인 (10분)
    const myRecord = bossData.participants?.[uid];
    if (myRecord?.lastAttack) {
        const lastAttack = myRecord.lastAttack.toDate?.() || new Date(0);
        const elapsed = (Date.now() - lastAttack.getTime()) / 1000;
        if (elapsed < 600) {
            const remaining = Math.ceil(600 - elapsed);
            throw new HttpsError("failed-precondition", `쿨타임: ${Math.floor(remaining / 60)}분 ${remaining % 60}초 남았습니다.`);
        }
    }

    // 스킬 기반 데미지 계산
    const power = userData.power || 10;
    const job = userData.job || '무직';
    const { damage, bonusGold, skillName, hitLog } = calcSkillDamage(power, job);
    const newHp = Math.max(0, bossData.hp - damage);
    const isDefeated = newHp <= 0;

    const participantUpdate = {
        damage: (myRecord?.damage || 0) + damage,
        nick: userData.nick,
        job,
        lastAttack: new Date()
    };

    // 도적 골드 보너스 즉시 지급
    if (bonusGold > 0) {
        await userRef.update({ gold: FieldValue.increment(bonusGold) });
    }

    if (isDefeated) {
        // 보스 처치 처리
        const allParticipants = { ...(bossData.participants || {}), [uid]: participantUpdate };
        await bossRef.update({ hp: 0, status: 'defeated', defeatedAt: new Date(), participants: allParticipants });

        // 기여도 순 정렬 후 보상 지급 + 알림
        const sorted = Object.entries(allParticipants).sort((a, b) => b[1].damage - a[1].damage);
        const rewardTable = [
            { xp: 200, gold: 400 },
            { xp: 150, gold: 300 },
            { xp: 100, gold: 200 },
        ];

        // 참가자별 보상 지급 (1회 DB 쓰기로 xp+gold+power 처리)
        await Promise.all(sorted.map(async ([pUid, pData], i) => {
            const base = rewardTable[i] || { xp: 60, gold: 125 };
            const isMakta = pUid === uid;
            const bonus = isMakta ? { xp: 60, gold: 200 } : { xp: 0, gold: 0 };
            await grantRewards(pUid, {
                xp: base.xp + bonus.xp,
                gold: base.gold + bonus.gold
            });
        }));

        const batch = db.batch();
        sorted.forEach(([pUid, pData], i) => {
            const rank = i + 1;
            const base = rewardTable[i] || { xp: 60, gold: 125 };
            const isMakta = pUid === uid;
            const bonus = isMakta ? { xp: 60, gold: 200 } : { xp: 0, gold: 0 };
            const totalXp = base.xp + bonus.xp;
            const totalGold = base.gold + bonus.gold;

            // 알림 전송
            const rankEmoji = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}위`;
            const maktaText = isMakta ? ' (막타 보너스!)' : '';
            const notiRef = db.collection("users").doc(pUid).collection("notifications").doc();
            batch.set(notiRef, {
                type: 'worldBoss',
                message: `👹 월드 보스 처치! ${rankEmoji} 보상: +${totalXp} XP / +${totalGold} G${maktaText}`,
                isRead: false,
                createdAt: admin.firestore.Timestamp.now()
            });
        });
        await batch.commit();

        return { status: "success", damage, bonusGold, skillName, hitLog, isDefeated: true };
    } else {
        await bossRef.update({
            hp: newHp,
            [`participants.${uid}`]: participantUpdate
        });
        return { status: "success", damage, bonusGold, skillName, hitLog, isDefeated: false };
    }
});

// 월드 보스 상태 확인 및 소환 (처치 후 2시간 경과 시 자동 소환)
exports.checkWorldBoss = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");

    const bossRef = db.collection("worldBoss").doc("current");
    const bossSnap = await bossRef.get();

    if (!bossSnap.exists) {
        const maxHp = Math.floor(Math.random() * 12001) + 8000;
        await bossRef.set({ hp: maxHp, maxHp, status: 'alive', spawnedAt: new Date(), participants: {} });
        return { status: "spawned" };
    }

    const boss = bossSnap.data();
    if (boss.status === 'alive') return { status: "alive" };

    // 처치 후 1분 경과 확인
    const defeatedAt = boss.defeatedAt?.toDate?.() || new Date(0);
    const elapsed = (Date.now() - defeatedAt.getTime()) / 1000;
    if (elapsed < 60) {
        const remaining = Math.ceil(60 - elapsed);
        return { status: "waiting", remaining };
    }

    // 1분 경과 → 새 보스 소환
    const maxHp = Math.floor(Math.random() * 12001) + 8000;
    await bossRef.set({ hp: maxHp, maxHp, status: 'alive', spawnedAt: new Date(), participants: {} });
    return { status: "spawned" };
});

// ─── [마이그레이션: 기존 유저 HP 추가] ───
exports.migrateHp = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const usersSnap = await db.collection("users").get();
    const batch = db.batch();
    let count = 0;

    usersSnap.forEach(docSnap => {
        const data = docSnap.data();
        if (data.hp === undefined) {
            batch.update(docSnap.ref, { hp: 100, maxHp: 100 });
            count++;
        }
    });

    await batch.commit();
    return { status: "success", updated: count };
});

// ─── [마이그레이션: 갑옷 보유 유저 maxHp 재계산] ───
exports.migrateArmorHp = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const usersSnap = await db.collection("users").get();
    const batch = db.batch();
    let count = 0;

    usersSnap.forEach(docSnap => {
        const data = docSnap.data();
        const armor = data.equipment?.armor;
        if (armor) {
            // bonusHp가 0이거나 없으면 → 구매 당시 maxHp 미설정된 케이스
            const correctBonusHp = armor.bonusHp > 0 ? armor.bonusHp : 100;
            const correctMaxHp = 100 + correctBonusHp;
            if ((data.maxHp || 100) !== correctMaxHp || (armor.bonusHp || 0) !== correctBonusHp) {
                batch.update(docSnap.ref, {
                    maxHp: correctMaxHp,
                    hp: correctMaxHp,
                    'equipment.armor.bonusHp': correctBonusHp
                });
                count++;
            }
        }
    });

    await batch.commit();
    return { status: "success", updated: count };
});

// ─── [PVP: 대기열 입장] ───
exports.joinPvpQueue = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);
    const queueRef = db.collection("pvpQueue").doc("slot");

    const userSnap = await userRef.get();
    const userData = userSnap.data();

    if ((userData.gold || 0) < 100)
        throw new HttpsError("failed-precondition", "골드가 부족합니다. (100G 필요)");

    // 전직 보너스 포함 공격력 즉석 재계산
    const { level } = getLevelInfoServer(userData.xp || 0);
    const weaponBonusAtk = userData.equipment?.weapon?.bonusAtk || 0;
    const jobAtkBonus = userData.jobAtkBonus || 0;
    const myPower = calcPower(level, weaponBonusAtk, jobAtkBonus);
    const myMaxHp = userData.maxHp || userData.hp || 100;

    // power 캐시도 최신값으로 동기화
    await userRef.update({ gold: FieldValue.increment(-100), power: myPower });

    let result;
    try {
        result = await db.runTransaction(async (t) => {
            const queueSnap = await t.get(queueRef);

            if (!queueSnap.exists || !queueSnap.data()?.uid) {
                t.set(queueRef, {
                    uid, nick: userData.nick,
                    power: myPower,
                    hp: myMaxHp,
                    maxHp: myMaxHp,
                    job: userData.job || '무직',
                    joinedAt: new Date()
                });
                return { status: 'waiting' };
            }

            const opp = queueSnap.data();
            if (opp.uid === uid) return { status: 'already_waiting' };

            const matchRef = db.collection("pvpMatches").doc();
            const now = new Date();
            t.set(matchRef, {
                p1: { uid: opp.uid, nick: opp.nick, hp: opp.hp, maxHp: opp.maxHp, power: opp.power, job: opp.job, action: null, shields: 3 },
                p2: { uid, nick: userData.nick, hp: myMaxHp, maxHp: myMaxHp, power: myPower, job: userData.job || '무직', action: null, shields: 3 },
                status: 'active', turn: 1, maxTurns: 30,
                turnDeadline: new Date(now.getTime() + 6000),
                log: ['⚔️ PVP 시작! 5초 안에 행동을 선택하세요.'],
                winner: null, uids: [opp.uid, uid], createdAt: now
            });
            t.delete(queueRef);
            return { status: 'matched', matchId: matchRef.id };
        });
    } catch (e) {
        await userRef.update({ gold: FieldValue.increment(100) });
        throw new HttpsError("internal", "매칭 오류: " + e.message);
    }
    return result;
});

// ─── [PVP: 액션 제출] ───
exports.submitPvpAction = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const { matchId, action } = request.data;
    if (!['attack', 'defend'].includes(action))
        throw new HttpsError("invalid-argument", "잘못된 액션");

    const matchRef = db.collection("pvpMatches").doc(matchId);
    let resolveResult = null;

    await db.runTransaction(async (t) => {
        const matchSnap = await t.get(matchRef);
        if (!matchSnap.exists) throw new HttpsError("not-found", "매치 없음");

        const match = matchSnap.data();
        if (match.status !== 'active') throw new HttpsError("failed-precondition", "종료된 매치");

        const isP1 = match.p1.uid === uid;
        const isP2 = match.p2.uid === uid;
        if (!isP1 && !isP2) throw new HttpsError("permission-denied", "참가자 아님");

        const playerKey = isP1 ? 'p1' : 'p2';
        const oppKey    = isP1 ? 'p2' : 'p1';
        const player    = match[playerKey];
        const opp       = match[oppKey];

        // 방어구 없으면 강제 공격 전환
        const effectiveAction = (action === 'defend' && player.shields <= 0) ? 'attack' : action;
        const update = {};
        update[`${playerKey}.action`] = effectiveAction;

        let oppAction = opp.action;
        const now = Date.now();
        const deadline = match.turnDeadline.toMillis ? match.turnDeadline.toMillis() : Number(match.turnDeadline);
        if (!oppAction && now > deadline) {
            oppAction = opp.shields > 0 ? 'defend' : 'attack';
            update[`${oppKey}.action`] = oppAction;
        }

        if (oppAction) {
            const p1Action = isP1 ? effectiveAction : oppAction;
            const p2Action = isP1 ? oppAction : effectiveAction;

            let p1Dmg = 0, p2Dmg = 0;
            let roundLog = `턴 ${match.turn}: `;

            // 스킬 데미지 계산 (공격 시, 골드 스틸은 PVP에서 미적용)
            const p1Skill = p1Action === 'attack' ? calcSkillDamage(match.p1.power, match.p1.job) : null;
            const p2Skill = p2Action === 'attack' ? calcSkillDamage(match.p2.power, match.p2.job) : null;

            if (p1Action === 'attack' && p2Action === 'attack') {
                p2Dmg = p1Skill.damage;
                p1Dmg = p2Skill.damage;
                roundLog += `${p1Skill.skillName} vs ${p2Skill.skillName}! ${match.p1.nick}→-${p2Dmg} / ${match.p2.nick}→-${p1Dmg}`;
            } else if (p1Action === 'attack' && p2Action === 'defend') {
                p2Dmg = Math.floor(p1Skill.damage * 0.3);
                roundLog += `🛡️ ${match.p2.nick} 방어! ${p1Skill.skillName} -${p2Dmg} (감소됨)`;
            } else if (p1Action === 'defend' && p2Action === 'attack') {
                p1Dmg = Math.floor(p2Skill.damage * 0.3);
                roundLog += `🛡️ ${match.p1.nick} 방어! ${p2Skill.skillName} -${p1Dmg} (감소됨)`;
            } else {
                roundLog += `🛡️ 쌍방 방어 (피해 없음)`;
            }

            const newP1Hp = Math.max(0, match.p1.hp - p1Dmg);
            const newP2Hp = Math.max(0, match.p2.hp - p2Dmg);
            const newTurn = match.turn + 1;

            let newP1Shields = match.p1.shields;
            let newP2Shields = match.p2.shields;
            if (p1Action === 'attack') newP1Shields = Math.min(5, newP1Shields + 1);
            else newP1Shields = Math.max(0, newP1Shields - 1);
            if (p2Action === 'attack') newP2Shields = Math.min(5, newP2Shields + 1);
            else newP2Shields = Math.max(0, newP2Shields - 1);

            let winner = null, status = 'active';
            if (newP1Hp <= 0 && newP2Hp <= 0) {
                winner = 'draw'; status = 'finished';
                roundLog += ' → 🤝 동시 KO! 무승부';
            } else if (newP1Hp <= 0) {
                winner = match.p2.uid; status = 'finished';
                roundLog += ` → 🏆 ${match.p2.nick} 승리!`;
            } else if (newP2Hp <= 0) {
                winner = match.p1.uid; status = 'finished';
                roundLog += ` → 🏆 ${match.p1.nick} 승리!`;
            } else if (newTurn > match.maxTurns) {
                status = 'finished';
                const p1Score = newP1Hp * match.p2.maxHp;
                const p2Score = newP2Hp * match.p1.maxHp;
                if (p1Score === p2Score) {
                    winner = 'draw';
                    roundLog += ` → ⏰ 30턴 종료! 동률 무승부`;
                } else if (p1Score > p2Score) {
                    winner = match.p1.uid;
                    roundLog += ` → ⏰ 30턴 종료! ${match.p1.nick} HP 우세 승리`;
                } else {
                    winner = match.p2.uid;
                    roundLog += ` → ⏰ 30턴 종료! ${match.p2.nick} HP 우세 승리`;
                }
            }

            update['p1.hp'] = newP1Hp;       update['p2.hp'] = newP2Hp;
            update['p1.shields'] = newP1Shields; update['p2.shields'] = newP2Shields;
            update['p1.action'] = null;        update['p2.action'] = null;
            update['turn'] = newTurn;
            update['log'] = FieldValue.arrayUnion(roundLog);
            update['turnDeadline'] = new Date(Date.now() + 5500);
            if (status === 'finished') { update['status'] = 'finished'; update['winner'] = winner; }
            resolveResult = { status, winner, p1uid: match.p1.uid, p2uid: match.p2.uid };
        }

        t.update(matchRef, update);
    });

    if (resolveResult?.status === 'finished') {
        if (resolveResult.winner === 'draw') {
            await db.collection("users").doc(resolveResult.p1uid).update({ gold: FieldValue.increment(100) });
            await db.collection("users").doc(resolveResult.p2uid).update({ gold: FieldValue.increment(100) });
        } else if (resolveResult.winner) {
            const loserUid = resolveResult.winner === resolveResult.p1uid ? resolveResult.p2uid : resolveResult.p1uid;
            await grantRewards(resolveResult.winner, { gold: 190 });
            await db.collection("users").doc(resolveResult.winner).update({ pvpWins:   FieldValue.increment(1) });
            await db.collection("users").doc(loserUid).update(           { pvpLosses: FieldValue.increment(1) });
        }
    }
    return { status: "success" };
});

// ─── [PVP: 기권] ───
exports.forfeitPvp = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const { matchId } = request.data;
    const matchRef = db.collection("pvpMatches").doc(matchId);
    const matchSnap = await matchRef.get();
    if (!matchSnap.exists) throw new HttpsError("not-found", "매치 없음");
    const match = matchSnap.data();
    if (match.status !== 'active') throw new HttpsError("failed-precondition", "종료된 매치");
    const isP1 = match.p1.uid === uid;
    const isP2 = match.p2.uid === uid;
    if (!isP1 && !isP2) throw new HttpsError("permission-denied", "참가자 아님");
    const winner = isP1 ? match.p2.uid : match.p1.uid;
    const loserNick = isP1 ? match.p1.nick : match.p2.nick;
    await matchRef.update({ status: 'finished', winner, log: FieldValue.arrayUnion(`🏳️ ${loserNick} 기권! 상대방 승리`) });
    await grantRewards(winner, { gold: 190 });
    await db.collection("users").doc(winner).update({ pvpWins:   FieldValue.increment(1) });
    await db.collection("users").doc(uid).update(   { pvpLosses: FieldValue.increment(1) });
    return { status: 'success' };
});

// ─── [PVP: 대기열 취소] ───
exports.cancelPvpQueue = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인 필요");
    const uid = request.auth.uid;
    const queueRef = db.collection("pvpQueue").doc("slot");
    const queueSnap = await queueRef.get();
    if (queueSnap.exists && queueSnap.data()?.uid === uid) {
        await queueRef.delete();
        await db.collection("users").doc(uid).update({ gold: FieldValue.increment(100) });
    }
    return { status: 'success' };
});

// ─── [경험치 던전 보상 지급] ───
exports.claimXpDungeonReward = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const { level } = request.data;
    if (![1, 2, 3, 4].includes(level)) throw new HttpsError("invalid-argument", "잘못된 던전 레벨");

    const uid = request.auth.uid;
    const userRef = db.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data();

    // 레벨 제한 서버 검증
    const { level: userLevel } = getLevelInfoServer(userData.xp || 0);
    const minLevelRequired = { 1: 1, 2: 1, 3: 1, 4: 10 };
    if (userLevel < minLevelRequired[level]) {
        throw new HttpsError("failed-precondition", `레벨 ${minLevelRequired[level]} 이상이어야 입장 가능합니다.`);
    }

    // 쿨타임 확인 (600초)
    const lastClear = userData.xpDungeon?.lastClear;
    if (lastClear) {
        const elapsed = (Date.now() - lastClear.toMillis()) / 1000;
        if (elapsed < 600) {
            const rem = Math.ceil(600 - elapsed);
            const h = Math.floor(rem / 3600), m = Math.floor((rem % 3600) / 60);
            throw new HttpsError("failed-precondition", `쿨타임 중입니다. (${h > 0 ? h + '시간 ' : ''}${m}분 남음)`);
        }
    }

    const xpRewards = { 1: 30, 2: 60, 3: 100, 4: 150 };
    const xpReward = xpRewards[level];

    await grantRewards(uid, {
        xp: xpReward,
        extra: { 'xpDungeon.lastClear': admin.firestore.Timestamp.now() }
    });

    return { status: "success", xpReward };
});

// ─── [마이그레이션: 기존 유저 xpDungeon 필드 추가] ───
exports.migrateXpDungeon = onCall(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const usersSnap = await db.collection("users").get();
    const batch = db.batch();
    let count = 0;

    usersSnap.forEach(docSnap => {
        const data = docSnap.data();
        if (!data.xpDungeon) {
            batch.update(docSnap.ref, { xpDungeon: { lastPlayed: {} } });
            count++;
        }
    });

    await batch.commit();
    return { status: "success", updated: count };
});