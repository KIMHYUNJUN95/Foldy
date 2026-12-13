// 0-J J5 (202612220101): employment_type_history 는 그 회사의 어드민 단계만 바꾼다 — DB 트리거가 모든 넣기 · 고치기 · 지우기를
// 행위자로 확인한다. 개발 시드 스크립트(seed-attendance-demo.js · deck-demo-payroll.js)가 같이 쓰는 도우미.
//   - 넣기: created_by_user_id 가 그 회사의 활성 어드민이어야 한다 → assertOrgAdmin 으로 먼저 확인.
//   - 지우기: 행위자가 있어야 한다 → apply_employment_type_change RPC(한 거래 안에서 행위자를 넘김)로 사람마다 지운다.
// 서비스 키 전용. 운영 DB 에 돌리지 않는다(스크립트 자체가 데모 조직만 다룬다).

/** 이 회사에서 userId 가 활성 어드민 단계인지 확인하고, 아니면 멈춘다. */
async function assertOrgAdmin(db, orgId, userId, label = "기록자") {
  const { data, error } = await db
    .from("memberships")
    .select("tier, status")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`${label} 단계 확인: ${error.message}`);
  if (!data || data.status !== "active" || data.tier !== "admin") {
    throw new Error(`${label} 가 이 회사의 활성 어드민이 아니다(단계 ${data?.tier ?? "없음"}) — 고용 형태는 어드민만 쓸 수 있다(0-J J5).`);
  }
}

/** 이 회사에서 가장 먼저 들어온 활성 어드민 단계 멤버(없으면 null). */
async function findOrgAdmin(db, orgId) {
  const { data, error } = await db
    .from("memberships")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("status", "active")
    .eq("tier", "admin")
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`어드민 찾기: ${error.message}`);
  return data?.[0]?.user_id ?? null;
}

/** userIds 의 고용 형태 이력을 어드민 행위자로 지운다(사람마다 RPC 한 번 = 한 거래). actorId 가 없으면 회사 어드민을 찾는다. */
async function deleteEmploymentTypes(db, orgId, userIds, actorId) {
  if (!userIds.length) return 0;
  const { data: rows, error } = await db
    .from("employment_type_history")
    .select("id, user_id")
    .eq("organization_id", orgId)
    .in("user_id", userIds);
  if (error) throw new Error(`employment_type_history 읽기: ${error.message}`);
  if (!rows.length) return 0;
  const actor = actorId ?? (await findOrgAdmin(db, orgId));
  if (!actor) throw new Error("고용 형태 지우기: 이 회사에 활성 어드민이 없다(0-J J5 — 어드민만 지울 수 있다).");
  const byUser = new Map();
  for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.id]);
  let deleted = 0;
  for (const [userId, ids] of byUser) {
    const { data, error: rpcError } = await db.rpc("apply_employment_type_change", {
      p_actor_user_id: actor,
      p_organization_id: orgId,
      p_user_id: userId,
      p_delete_ids: ids,
    });
    if (rpcError) throw new Error(`employment_type_history 지우기: ${rpcError.message}`);
    if (data?.result !== "ok") throw new Error(`employment_type_history 지우기: ${data?.result ?? "실패"}`);
    deleted += data.deleted ?? 0;
  }
  return deleted;
}

module.exports = { assertOrgAdmin, findOrgAdmin, deleteEmploymentTypes };
