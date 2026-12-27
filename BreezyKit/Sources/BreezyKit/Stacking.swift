import Foundation

/// Others' cards and lanes that are drawn but not on the board yet, as a card made here found them, and the cards' heights.
public struct Beside {
  public internal(set) var board = Board()
  var heights: [String: Double] = [:]

  public init() {}

  /// What `shown`, a board with others' live edits over it, has and `b` lacks.
  public init(_ shown: Board, over b: Board, heightOf: HeightOf) {
    board = Board(cards: shown.cards.filter { b.card($0.id) == nil }.sorted { $0.y < $1.y }, lanes: shown.lanes.filter { b.lane($0.id) == nil })
    for c in board.cards { heights[c.id] = heightOf(c.id) }
  }

  var ids: Set<String> { Set(board.cards.map(\.id) + board.lanes.map(\.id)) }
}

extension Board {
  /// Where everything but cards `ids` stands, for a drag's `Room`, or for typing to be taken back to.
  public func layout(excluding ids: Set<String> = []) -> Layout {
    let others = cards.filter { !ids.contains($0.id) }
    return Layout(
      cardX: Dictionary(uniqueKeysWithValues: others.map { ($0.id, $0.x) }),
      cardY: Dictionary(uniqueKeysWithValues: others.map { ($0.id, $0.y) }),
      laneH: Dictionary(uniqueKeysWithValues: lanes.map { ($0.id, $0.h) })
    )
  }

  /// Ends a drag: the held cards drop into the places kept for them.
  public mutating func land(_ ids: Set<String>, room: Room) {
    settle(room.heightOf, held: ids, base: room.base, land: true, lead: room.lead)
  }

  /// Stacks every lane, around others' unfinished `by` too; with `base` from where all stood then.
  public mutating func gravity(_ heightOf: HeightOf, beside by: Beside = Beside(), base: Layout? = nil) {
    let (c, l) = (cards.count, lanes.count)
    let theirs = by.board.cards.filter { card($0.id) == nil }, ids = Set(theirs.map(\.id))
    let fresh = by.board.lanes.filter { lane($0.id) == nil }
    var base = base
    // a card pushed down past one of theirs comes after it the next time, so again until all stay: a card stacked at
    // one step is not moved by the next, which changed nothing of it
    for _ in 0...c {
      let was = self
      cards += theirs
      lanes += fresh
      settle({ ids.contains($0) ? by.heights[$0]! : heightOf($0) }, base: base, own: c)
      cards.removeLast(cards.count - c)
      lanes.removeLast(lanes.count - l)
      if theirs.isEmpty || (base == nil && self == was) { break }
      base = nil
    }
  }

  /// Makes room, for the screen alone, for the cards others have in hand, `tall` their heights as typed: what stands
  /// below one in its lane stands below it, and the lane grows, as once the edit is saved. Nothing goes up, so the
  /// places kept for cards `held` in a drag here stay free. With `was`, the board this one shows others' edits over, also
  /// for a card another is making, which comes first at its top, and for one they moved from where `was` has it: the
  /// lane it left and the one it is over are stacked as their drag stacks them, from where all stood and by where it is
  /// on the grid.
  public mutating func makeRoom(_ tall: [String: Double], heightOf: HeightOf, held: Set<String> = [], was: Board? = nil) {
    func h(_ id: String) -> Double { tall[id] ?? heightOf(id) }
    let theirs = was == nil ? [] : cards.filter { tall[$0.id] != nil }
    let made = Set(theirs.filter { was?.card($0.id) == nil }.map(\.id))
    let moved = Set(theirs.filter { c in was?.card(c.id).map { $0.x != c.x || $0.y != c.y } == true }.map(\.id))
    func keep(_ part: Board) {
      for c in part.cards where !moved.contains(c.id) && !made.contains(c.id) { (cards[cardIndex(c.id)!].x, cards[cardIndex(c.id)!].y) = (c.x, c.y) }
      for l in part.lanes { lanes[lanes.firstIndex { $0.id == l.id }!].h = l.h }
    }
    // copies of theirs, which stay as they show
    var part = Board(cards: cards.filter { !held.contains($0.id) }.map {
      var c = $0
      if moved.contains(c.id) { (c.x, c.y) = (snap(c.x), snap(c.y)) } else if made.contains(c.id) { c.y -= 0.001 }
      return c
    }, lanes: [])
    func takes(_ l: Lane, _ c: Card) -> Bool {
      l.rect.takes(c.rect(height: h(c.id)), past: Metrics.grid) || was?.card(c.id).map { l.rect.takes($0.rect(height: h(c.id))) } == true
    }
    part.lanes = lanes.filter { l in part.cards.contains { moved.contains($0.id) && takes(l, $0) } }
    let stacked = Set(part.lanes.map(\.id))
    if !stacked.isEmpty {
      part.settle(h, held: moved)
      keep(part)
    }
    part.lanes = lanes.filter { l in !stacked.contains(l.id) && part.cards.contains { tall[$0.id] != nil && l.rect.takes($0.rect(height: h($0.id))) } }
    guard !part.lanes.isEmpty else { return }
    part.settle(h, own: 0)
    keep(part)
  }

  /// Ends a drag on a board drawn other than stored, for what others have in hand: on `shown`, the board as drawn with
  /// the held where they are let go by `lead`, `tall` its heights. Each lands below the card of its lane it lands below
  /// there, on the board as without what is only drawn, which is not this device's to store: the others as on `start`,
  /// the board the drag began on, where a lane has the cards it had.
  public mutating func landDrawn(_ ids: Set<String>, on shown: Board, tall: HeightOf, start: Board, heightOf: HeightOf, lead: String? = nil) {
    var shown = shown
    shown.settle(tall, held: ids, land: true, lead: lead)
    let base = start.layout(excluding: ids)
    func rect(_ c: Card) -> Rect { c.rect(height: tall(c.id)) }
    for (i, c) in shown.cards.filter({ ids.contains($0.id) }).sorted(by: { $0.y < $1.y }).enumerated() {
      guard let l = shown.lanes.first(where: { $0.rect.takes(rect(c)) }), let was = start.lane(l.id), let at = cardIndex(c.id) else { continue }
      func stood(_ n: Card) -> Bool { base.cardY[n.id] != nil && was.rect.takes(start.card(n.id)!.rect(height: heightOf(n.id))) }
      let above = shown.cards.filter { $0.y < c.y && rect($0).sharesColumn(with: rect(c)) && stood($0) }.max { $0.y < $1.y }
      // its top just after that one's, or the first of its column: stacking orders by tops
      (cards[at].x, cards[at].y) = (c.x, (above.map { base.cardY[$0.id]! + 1 } ?? was.y + Metrics.stackTop - 1) + Double(i) / 1000)
    }
    settle(heightOf, base: base)
  }

  /// Floats the cards in each lane up their columns in order of their tops, as one that grew at a stroke has its
  /// centre below the next one's; lanes grow to fit.
  /// Cards `held` in a drag stay where they are but are ordered by centres, as a block by their top card, and
  /// keep their places free, centred in the column under them; `land` moves them in. Those above or below `lead`, the
  /// one the drag holds them by, that are over no lane go into its lane with it. One a lane grows over is centred in
  /// the column under it, once: grown, the lane has it where it is stored. With `base` the others start from where they
  /// stood when the drag began, so dragging away gives cards back their places. Cards from the `own`th on
  /// are others', and do not float up from where they are.
  mutating func settle(_ heightOf: HeightOf, held: Set<String> = [], base: Layout? = nil, land: Bool = false, own: Int = .max, lead: String? = nil) {
    if let base {
      for i in cards.indices { if let y = base.cardY[cards[i].id] { (cards[i].x, cards[i].y) = (base.cardX[cards[i].id]!, y) } }
      for i in lanes.indices { if let h = base.laneH[lanes[i].id] { lanes[i].h = h } }
    }
    struct Box {
      var index: Int
      var rect: Rect
      var held: Bool
      /// How far past a lane's end it may begin, for `takes`: a held card right below, but none that is over another lane.
      var past: Double
      /// Loose until the lane grew over it.
      var taken = false
    }
    let boxes = cards.indices.map { i in
      let rect = cards[i].rect(height: heightOf(cards[i].id)), h = held.contains(cards[i].id)
      return Box(index: i, rect: rect, held: h, past: !h ? 0 : lanes.contains { $0.rect.takes(rect, past: -.infinity) } ? -.infinity : Metrics.grid)
    }
    var done = Set<Int>()
    let by = lead.flatMap { id in boxes.first { $0.held && cards[$0.index].id == id } }
    for li in lanes.indices {
      var members: [Box] = []
      // again once the lane has grown over a card below it, as every other device stacks from the grown lane
      while true {
        let area = lanes[li].rect
        let leads = by.map { !done.contains($0.index) && area.takes($0.rect, past: $0.past) } ?? false
        func along(_ x: Box) -> Bool {
          x.held && x.rect.sharesColumn(with: by!.rect) && !lanes.contains { $0.rect.takes(x.rect, past: x.past) }
        }
        var inside = boxes.filter { !done.contains($0.index) && (area.takes($0.rect, past: $0.past) || (leads && along($0))) }
        if inside.count == members.count { break }
        if !members.isEmpty {
          let was = Set(members.filter { !$0.taken }.map(\.index))
          for i in inside.indices { inside[i].taken = !was.contains(inside[i].index) }
        }
        members = inside
        let top = members.filter(\.held).min { $0.rect.y < $1.rect.y }
        func key(_ b: Box) -> (Double, Int, Double, Int) {
          guard let top else { return (b.rect.y, 1, b.rect.h, b.index) }
          return b.held ? (top.rect.y + top.rect.h / 2, 0, b.rect.y, b.index) : (b.rect.y + b.rect.h / 2, 1, b.rect.y, b.index)
        }
        var placed: [Rect] = []
        for b in members.sorted(by: { key($0) < key($1) }) {
          let x = b.held || b.taken ? lanes[li].column(for: b.rect) : b.rect.x
          var y = max(lanes[li].y + Metrics.stackTop, b.index < own ? -.infinity : b.rect.y)
          for p in placed where p.sharesColumn(with: Rect(x: x, y: 0, w: b.rect.w, h: 0)) { y = max(y, p.lineBelow) }
          let r = Rect(x: x, y: y, w: b.rect.w, h: b.rect.h)
          placed.append(r)
          if !b.held || land { (cards[b.index].x, cards[b.index].y) = (x, y) }
          lanes[li].h = max(lanes[li].h, r.lineBelow - lanes[li].y)
        }
      }
      for b in members { done.insert(b.index) }
    }
  }

  /// Card `id` and the cards below it in its lane's column.
  public func pile(_ id: String, heightOf: HeightOf) -> [String] {
    guard let c = card(id) else { return [] }
    let cr = c.rect(height: heightOf(id))
    guard let lane = lanes.first(where: { $0.rect.takes(cr) }) else { return [id] }
    return cards.filter { x in
      let xr = x.rect(height: heightOf(x.id))
      return x.id == id || (x.y > c.y && cr.sharesColumn(with: xr) && lane.rect.takes(xr))
    }.map(\.id)
  }
}

extension Lane {
  /// Where across this lane a card `r` goes: centred in the column under its centre, or in the
  /// lane when wider than a column. Columns share the width, as many as fit a card and a grid.
  func column(for r: Rect) -> Double {
    let n = max(1, ((w - Metrics.grid) / (Metrics.cardWidth + Metrics.grid)).rounded(.down))
    let cw = w / n
    guard r.w <= cw else { return x + (w - r.w) / 2 }
    let i = min(max(((r.x + r.w / 2 - x) / cw).rounded(.down), 0), n - 1)
    return x + i * cw + (cw - r.w) / 2
  }
}
