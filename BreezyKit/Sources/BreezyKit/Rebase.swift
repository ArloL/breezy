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
  /// Nor is any place in its lane to a card the step takes away, one it made: there another's card moved past it or a
  /// drag of it cannot be told from the stacking, so it goes unless it has left the lane or says or looks other than it did.
  static func stepBack(from: Board, to: Board, now: Board) -> Board {
    func stacked(_ b: Board) -> [String: (c: Card, l: Lane?)] {
      Dictionary(b.cards.map { ($0.id, ($0, b.stackedIn($0))) }, uniquingKeysWith: { a, _ in a })
    }
    func column(_ c: Card) -> Rect { c.rect(height: 0) }
    let was = stacked(from), present = stacked(now)
    var base = from, mine = to
    for i in from.cards.indices {
      let c = from.cards[i]
      if let l = was[c.id]?.l, let (n, at) = present[c.id], at?.id == l.id, !to.cards.contains(where: { $0.id == c.id }) {
        (base.cards[i].x, base.cards[i].y) = (n.x, n.y)
        continue
      }
      guard let l = was[c.id]?.l, let (n, at) = present[c.id], let nl = at, n.x == c.x, n.y != c.y, (nl.id, nl.x, nl.y) == (l.id, l.x, l.y) else { continue }
      let kept = from.cards.allSatisfy { d in
        guard d.id != c.id, was[d.id]?.l?.id == l.id, let (e, at) = present[d.id], let el = at, el.id == l.id,
          column(d).sharesColumn(with: column(c)), column(e).sharesColumn(with: column(n))
        else { return true }
        return (d.y < c.y) == (e.y < n.y)
      }
      guard kept else { continue }
      // where the step has it in the same column, as far on as it was pushed; a lane of another width has other
      // columns, and it in one of them: no higher there than it stands, as two columns were stacked into one around what
      // pushed it
      if let j = to.cards.firstIndex(where: { $0.id == c.id }), let tl = to.stackedIn(to.cards[j]), tl.id == l.id {
        if tl.w != l.w {
          mine.cards[j].y = max(mine.cards[j].y + n.y - c.y, n.y)
        } else if to.cards[j].x - tl.x == c.x - l.x {
          mine.cards[j].y += n.y - c.y
        }
      }
      base.cards[i].y = n.y
    }
    return rebase(base: base, mine: mine, theirs: now)
  }

  /// Puts card `id`, being written here, where it was in its lane's column in `was`, now that others changed the lane to
  /// this, stored as `raw`: they stack around it but write no place for it, so where they moved cards past each other, the
  /// room they left tells where it is for them; else it goes where it changes sides with the fewest cards, and of such
  /// places to one with room. The lane's end has room for it, but tells no more than that, as no card stands below to show
  /// a gap; and none if the card is `unsent`, made here and on no other board yet: nobody leaves that one any room. A card
  /// that was not in `was` changes sides with it too if `live` has it, by its top where its maker shows it, another's card
  /// not finished when it came: above the written card if not below its top, as one made at a card's place pushes that down.
  mutating func keepPlace(of id: String, raw: Board, was: Board, unsent: Bool = false, live: [String: Double] = [:]) {
    guard let index = cardIndex(id), let l = stackedIn(cards[index]) else { return }
    let c = cards[index].rect(height: 0)
    func column(_ b: Board) -> [Card] {
      b.cards.filter { b.stackedIn($0)?.id == l.id && $0.rect(height: 0).sharesColumn(with: c) }.sorted { $0.y < $1.y }
    }
    let all = column(self), others = all.filter { $0.id != id }, stood = column(was), before = stood.map(\.id)
    guard let at = before.firstIndex(of: id) else { return }
    let known = others.compactMap { before.firstIndex(of: $0.id) }, top = stood[at].y
    // half a place off the card's own: on one side of it, between no others
    let sides = others.map { d in before.firstIndex(of: d.id).map(Double.init) ?? live[d.id].map { Double(at) + ($0 > top ? 0.5 : -0.5) } }
    let moved = zip(known, known.dropFirst()).contains { $0 > $1 }
    var least = Double.infinity
    for k in 0...others.count {
      var from = l.y + Metrics.stackTop, y = from - 1
      if k > 0 {
        let prev = others[k - 1], after = all.firstIndex { $0.id == prev.id }! + 1
        from = raw.card(prev.id)!.y + (after < all.count ? all[after].y - prev.y : 0)
        y = prev.y + 1
      }
      let full = (k == others.count ? unsent : raw.card(others[k].id)!.y - from < 3 * Metrics.grid) ? 1.0 : 0
      let crossed = Double(sides.enumerated().count { n, i in i.map { n < k ? $0 > Double(at) : $0 < Double(at) } ?? false })
      let cost = (moved && (full > 0 || k == others.count) ? 1e6 : 0) + crossed * 2 + full
      if cost < least { (least, cards[index].y) = (cost, y) }
    }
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
