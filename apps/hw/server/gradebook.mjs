// Turns Canvas assignment groups and submissions into each student's
// percentage per group and overall, following Canvas's "current score" rules:
// ungraded work is left out (not counted as zero), excused work is left out,
// and a group's drop rules keep the scores that help the student most.

// An assignment counts toward grades unless it's unpublished, omitted from
// the final grade, or not graded at all.
function counts(assignment) {
  return assignment.published !== false
    && !assignment.omit_from_final_grade
    && assignment.grading_type !== 'not_graded';
}

function ratio(items) {
  let score = 0;
  let possible = 0;
  for (const it of items) { score += it.score; possible += it.possible; }
  return { score, possible };
}

// Choose `keep` of `candidates` (plus every `fixed` item) to maximize
// (or minimize) score / possible: Dinkelbach's method, which settles in a few
// rounds and is exact, so differing point values are handled like Canvas does.
function bestSubset(fixed, candidates, keep, maximize) {
  if (keep >= candidates.length) return candidates;
  const byValue = q => [...candidates]
    .sort((a, b) => {
      const d = (b.score - q * b.possible) - (a.score - q * a.possible);
      return maximize ? d : -d;
    })
    .slice(0, keep);
  let chosen = byValue(0);
  for (let round = 0; round < 50; round++) {
    const { score, possible } = ratio([...fixed, ...chosen]);
    if (possible <= 0) break;
    const next = byValue(score / possible);
    const current = new Set(chosen);
    if (next.every(it => current.has(it))) break;
    chosen = next;
  }
  return chosen;
}

// items: [{ assignmentId, score, possible }] that are graded for one student.
// Returns the items left after the group's drop rules.
export function applyDropRules(items, rules = {}) {
  const neverDrop = new Set((rules.never_drop ?? []).map(String));
  const fixed = items.filter(it => neverDrop.has(String(it.assignmentId)));
  let candidates = items.filter(it => !neverDrop.has(String(it.assignmentId)));
  // Canvas never drops every score in a group.
  const minKeep = fixed.length > 0 ? 0 : 1;
  const dropLowest = Math.max(0, Math.min(rules.drop_lowest ?? 0, candidates.length - minKeep));
  candidates = bestSubset(fixed, candidates, candidates.length - dropLowest, true);
  const dropHighest = Math.max(0, Math.min(rules.drop_highest ?? 0, candidates.length - minKeep));
  candidates = bestSubset(fixed, candidates, candidates.length - dropHighest, false);
  return [...fixed, ...candidates];
}

// groups: Canvas assignment groups with their assignments.
// submissionsByUser: Map(user id string -> [{ assignment_id, score, excused, posted_at }]).
// postedOnly leaves out scores not yet posted to students (posted_at null),
// as students' own Canvas view does.
// Returns Map(user id -> { groups: { [groupId]: percent | null }, total: percent | null }).
export function computeGrades({ groups, weighted, userIds, submissionsByUser, postedOnly = false }) {
  const assignmentGroup = new Map();
  for (const g of groups) {
    for (const a of g.assignments ?? []) {
      if (counts(a)) assignmentGroup.set(String(a.id), { groupId: String(g.id), possible: a.points_possible ?? 0 });
    }
  }

  const result = new Map();
  for (const userId of userIds) {
    const byGroup = new Map(groups.map(g => [String(g.id), []]));
    for (const s of submissionsByUser.get(String(userId)) ?? []) {
      const a = assignmentGroup.get(String(s.assignment_id));
      if (!a || s.excused || s.score == null) continue;
      if (postedOnly && !s.posted_at) continue;
      byGroup.get(a.groupId).push({ assignmentId: String(s.assignment_id), score: s.score, possible: a.possible });
    }

    const groupPercents = {};
    let weightedSum = 0;
    let weightUsed = 0;
    let earned = 0;
    let possible = 0;
    for (const g of groups) {
      const kept = applyDropRules(byGroup.get(String(g.id)), g.rules ?? {});
      const r = ratio(kept);
      const percent = r.possible > 0 ? (100 * r.score) / r.possible : null;
      groupPercents[String(g.id)] = percent;
      earned += r.score;
      possible += r.possible;
      const weight = g.group_weight ?? 0;
      if (percent != null && weight > 0) {
        weightedSum += weight * percent;
        weightUsed += weight;
      }
    }

    let total;
    if (weighted) total = weightUsed > 0 ? weightedSum / weightUsed : null;
    else total = possible > 0 ? (100 * earned) / possible : null;
    result.set(String(userId), { groups: groupPercents, total });
  }
  return result;
}
