// 새 보고서는 엔진 집계를 그대로 쓴다. 구버전은 저장된 판정 사유와 증거 범위에서 읽는다.
'use strict';

const levelOf = item => {
  const reason = item.reason ?? '';
  if (item.classification?.class === 'automation_failure') return 'check_incomplete';
  switch (item.level) {
    case 'bug_high':
    case 'bug_medium':
      return 'confirmed_bug';
    case 'ui_defect':
      // 구판의 시각 보고서에는 기하 확인 결과가 실리지 않았다.
      return item.visual?.criteria?.some(c => c.status === 'unmet' &&
        /겹|가림|가려|가리|가린|덮|잘[림렸려린리라]|넘침|가로 스크롤|대비|포커스|overlap|cover|clip|overflow|contrast|focus/i.test(`${c.text} ${c.evidence}`))
        ? 'needs_evidence_review' : 'confirmed_bug';
    case 'incomplete':
      return 'check_incomplete';
    case 'not_bug':
      return item.classification?.class?.startsWith('passed') ? 'passed' : 'check_incomplete';
    case 'hold':
      if (item.variantOf && item.classification?.class === 'not_applicable') {
        const explicit = ['requirement', 'constraint'].includes(item.check?.source?.kind);
        const allowsAbsence = (item.check?.read === 'count' && item.check?.expected === '0') ||
          (item.check?.read === 'visible' && item.check?.expected === 'false');
        if (!explicit || allowsAbsence) return 'check_incomplete';
      }
      if (/재실행에서 재현 안 됨|재현 화면에서 보이지 않음|재현 미실행|재현 판단 불가|실행 미완료/.test(reason)) return 'needs_retest';
      if (/입력칸이 잘못된 값|행동 실패가 재현|이름으로 고정한 대상이 없음/.test(reason)) return 'needs_rule_clarification';
      return 'needs_evidence_review';
    default:
      return item.level;
  }
};

function reportSummary(report) {
  const empty = { confirmed_bug: 0, needs_evidence_review: 0, needs_retest: 0, needs_rule_clarification: 0, check_incomplete: 0, passed: 0 };
  if (!report) return { levels: empty, findings: [] };
  const candidates = [...report.bugs, ...(report.visual ?? []), ...(report.hold ?? [])];
  const findings = candidates.map(i => ({
    id: i.id, title: report.headlines?.[i.findingId ?? i.variantOf ?? i.scenario ?? i.id]?.text ?? i.title, level: levelOf(i), page: i.page,
    confidence: i.confidence ?? (i.level === 'bug_high' ? 'high' : i.level === 'bug_medium' ? 'medium' : undefined),
    reproduction: i.reproduction?.result,
  }));
  if (report.version === 'report/3') {
    const severity = i => findings[i].confidence === 'high' ? 0 : findings[i].level === 'confirmed_bug' ? 1 : 2;
    const representatives = new Map();
    candidates.forEach((item, i) => {
      const key = item.findingId ?? i;
      const prior = representatives.get(key);
      // 발견 상세와 같은 원본을 고른다. 복제본은 원본이 없는 경우에만 대표가 된다.
      if (prior === undefined || (Number(!!item.variantOf) - Number(!!candidates[prior].variantOf) || severity(i) - severity(prior)) < 0)
        representatives.set(key, i);
    });
    const preview = [...representatives.values()].sort((a, b) => severity(a) - severity(b)).slice(0, 10).map(i => findings[i]);
    return { levels: report.levels, bugTypes: report.bugTypes, checkItems: report.checkItems, findings: preview };
  }

  const types = { function: 0, input: 0, routing: 0, ui: 0 };
  const groups = new Map();
  const add = (key, type) => { if (!groups.has(key)) groups.set(key, type); };
  candidates.forEach((item, index) => {
    if (findings[index].level !== 'confirmed_bug') return;
    const key = item.auto && item.visual?.criteria[0]?.status === 'unmet' ? `auto-visual:${item.auto.viewport}:header` : item.variantOf ?? item.scenario ?? item.id;
    add(key, item.bugType?.type ?? (item.level === 'ui_defect' ? 'ui' : 'function'));
  });
  for (const item of report.uiDefects ?? []) {
    let origin = '';
    try { origin = new URL(item.page).origin; } catch { /* 이전 저장본에 주소가 없을 수 있다. */ }
    add(`audit:${JSON.stringify([origin, item.kind,
      ...(item.pair ? [item.pair.subject, item.pair.blocker, item.pair.effect] : [item.target])])}`, item.bugType?.type ?? 'ui');
  }
  for (const type of groups.values()) if (Object.hasOwn(types, type)) types[type]++;
  const levels = { ...empty, confirmed_bug: groups.size };
  findings.forEach(({ level }, i) => {
    if (level !== 'confirmed_bug' && Object.hasOwn(levels, level) && (level !== 'check_incomplete' || candidates[i].check)) levels[level]++;
  });
  levels.needs_evidence_review += (report.observations ?? []).filter(o => o.held).length;
  levels.needs_rule_clarification += report.questions?.length ?? 0;
  levels.check_incomplete += (report.incomplete?.items ?? []).filter(i => i.check).length;
  levels.passed = report.passed?.checks ?? 0;
  return { levels, bugTypes: { ...types, total: groups.size }, findings: findings.slice(0, 10) };
}

module.exports = { reportSummary };
