import Foundation

extension Board {
  /// `mine`'s changes since `base`, made to `theirs` field by field; where `theirs` changed a field
  /// too, `theirs` wins. Undo uses it so that a step back leaves changes from another device alone.
  public static func rebase(base: Board, mine: Board, theirs: Board) -> Board {
    func pick<T: Equatable>(_ b: T, _ m: T, _ t: T) -> T { t == b ? m : t }
    func card(_ b: Card?, _ m: Card?, _ t: Card?) -> Card? {
      switch (b, m, t) {
      case let (b?, m?, t?):
        var c = t
        if t.x == b.x && t.y == b.y {
          c.x = m.x
          c.y = m.y
        }
        c.w = pick(b.w, m.w, t.w)
        c.text = pick(b.text, m.text, t.text)
        c.notes = pick(b.notes, m.notes, t.notes)
        c.color = pick(b.color, m.color, t.color)
        return c
      case let (b?, nil, t?): return t == b ? nil : t
      case (_?, _, nil): return nil
      case let (nil, m?, nil): return m
      case let (nil, _, t?): return t
      case (nil, nil, nil): return nil
      }
    }
    func lane(_ b: Lane?, _ m: Lane?, _ t: Lane?) -> Lane? {
      switch (b, m, t) {
      case let (b?, m?, t?):
        var l = t
        if t.x == b.x && t.y == b.y {
          l.x = m.x
          l.y = m.y
        }
        if t.w == b.w && t.h == b.h {
          l.w = m.w
          l.h = m.h
        }
        l.title = pick(b.title, m.title, t.title)
        return l
      case let (b?, nil, t?): return t == b ? nil : t
      case (_?, _, nil): return nil
      case let (nil, m?, nil): return m
      case let (nil, _, t?): return t
      case (nil, nil, nil): return nil
      }
    }
    func byID<T: Identifiable>(_ xs: [T]) -> [T.ID: T] { Dictionary(xs.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }

    let bc = byID(base.cards), mc = byID(mine.cards), tc = byID(theirs.cards)
    var cards: [String: Card] = [:]
    for id in Set(bc.keys).union(mc.keys).union(tc.keys) { cards[id] = card(bc[id], mc[id], tc[id]) }
    let mineIDs = mine.cards.map(\.id), baseIDs = base.cards.map(\.id), theirIDs = theirs.cards.map(\.id)
    let common = Set(mineIDs).intersection(baseIDs)
    let reordered = mineIDs.filter(common.contains) != baseIDs.filter(common.contains)
    let cardOrder = arrange(Set(cards.keys), primary: reordered ? mineIDs : theirIDs, other: reordered ? theirIDs : mineIDs)

    let bl = byID(base.lanes), ml = byID(mine.lanes), tl = byID(theirs.lanes)
    var lanes: [String: Lane] = [:]
    for id in Set(bl.keys).union(ml.keys).union(tl.keys) { lanes[id] = lane(bl[id], ml[id], tl[id]) }
    let laneOrder = arrange(Set(lanes.keys), primary: theirs.lanes.map(\.id), other: mine.lanes.map(\.id))

    return Board(cards: cardOrder.map { cards[$0]! }, lanes: laneOrder.map { lanes[$0]! })
  }

  /// An undo or redo of the step `from` → `to` on the board as it is `now`: `rebase`, but a card that kept its lane, its
  /// column and its order there was only pushed on by the lane's stacking, which is no change another device made to it.
  static func stepBack(from: Board, to: Board, now: Board) -> Board {
    func stacked(_ b: Board) -> [String: (c: Card, l: Lane?)] {
      Dictionary(b.cards.map { ($0.id, ($0, b.stackedIn($0))) }, uniquingKeysWith: { a, _ in a })
    }
    func column(_ c: Card) -> Rect { c.rect(height: 0) }
    let was = stacked(from), present = stacked(now)
    var base = from, mine = to
    for i in from.cards.indices {
      let c = from.cards[i]
      guard let l = was[c.id]?.l, let (n, at) = present[c.id], let nl = at, n.x == c.x, n.y != c.y, (nl.id, nl.x, nl.y) == (l.id, l.x, l.y) else { continue }
      let kept = from.cards.allSatisfy { d in
        guard d.id != c.id, was[d.id]?.l?.id == l.id, let (e, at) = present[d.id], let el = at, el.id == l.id,
          column(d).sharesColumn(with: column(c)), column(e).sharesColumn(with: column(n))
        else { return true }
        return (d.y < c.y) == (e.y < n.y)
      }
      guard kept else { continue }
      // where the step has it in the same column, as far on as it was pushed
      if let j = to.cards.firstIndex(where: { $0.id == c.id }), let tl = to.stackedIn(to.cards[j]), tl.id == l.id, to.cards[j].x - tl.x == c.x - l.x {
        mine.cards[j].y += n.y - c.y
      }
      base.cards[i].y = n.y
    }
    return rebase(base: base, mine: mine, theirs: now)
  }

  /// The lane that stacks `c`; its height is not known here, so a loose card hanging far over a lane's end counts too.
  private func stackedIn(_ c: Card) -> Lane? {
    let mid = c.x + c.w / 2
    return lanes.first { $0.x < mid && mid < $0.x + $0.w && c.y >= $0.y + Metrics.stackTop && c.y + 3 * Metrics.grid <= $0.y + $0.h }
  }

  /// `keep` in `primary`'s order; the rest follow what came before them in `other`.
  static func arrange(_ keep: Set<String>, primary: [String], other: [String]) -> [String] {
    var out = primary.filter(keep.contains)
    var placed = Set(out)
    var last = -1
    for id in other where keep.contains(id) {
      if placed.contains(id) {
        last = max(last, out.firstIndex(of: id)!)
        continue
      }
      last += 1
      out.insert(id, at: last)
      placed.insert(id)
    }
    return out
  }
}
