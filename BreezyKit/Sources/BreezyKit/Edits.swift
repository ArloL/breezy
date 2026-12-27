import Foundation

/// Where everything but the dragged cards stood when a drag began.
public struct Layout: Equatable, Sendable {
  public var cardX: [String: Double]
  public var cardY: [String: Double]
  public var laneH: [String: Double]
}

/// A drag in progress: the others make room for the held cards, starting from `base`.
public struct Room {
  public var base: Layout
  public var heightOf: HeightOf
  /// The card by which the drag holds the others.
  public var lead: String?
  /// Made among cards drawn below one another is writing in, which the board does not keep.
  var live = false

  public init(base: Layout, heightOf: @escaping HeightOf, lead: String? = nil) {
    self.base = base
    self.heightOf = heightOf
    self.lead = lead
  }
}

/// A place in a lane: a card's, which outlasts the card, or the end.
public struct LanePlace {
  var lane: String
  /// Where a new card's left edge goes, from the lane's.
  var dx: Double
  /// The card, then those above it in its column, the nearest first; nil for the end.
  var after: [String]?
}

/// Where the card written in or selected has the next one go: in its lane, or below where it stands loose.
public enum NextPlace {
  case lane(LanePlace), below(Rect)
}

extension Board {
  /// A new card at the grid point nearest (`x`, `y`), but across no lane's edge: fully inside the lane the pointer, at `px`,
  /// is in; one that would reach over a lane beside the pointer goes flush beside that, or into it where it finds no room,
  /// clear of other lanes, of cards, tall as `heightOf` says, and of `also`.
  @discardableResult
  public mutating func addCard(x: Double, y: Double, pointer px: Double? = nil, heightOf: HeightOf = { _ in 2 * Metrics.grid }, also: [Rect] = []) -> String {
    let px = px ?? x
    let w = Metrics.cardWidth, g = Metrics.grid
    var card = Card(id: newID(), x: snap(x), y: snap(y))
    let at = card.rect(height: 2 * g)
    func off(_ l: Lane, _ x: Double) -> Double { max(l.x - x, x - l.x - l.w, 0) }
    if let l = lanes.first(where: { y < $0.y + $0.h && $0.rect.contains(px, y) })
      ?? lanes.filter({ $0.rect.intersects(at) }).min(by: { off($0, px) < off($1, px) }) {
      var beside = at
      beside.x = px < l.x ? l.x - w : l.x + l.w
      if off(l, snap(px)) > 0 && !(rects(heightOf) + also).contains(where: { $0.intersects(beside) }) {
        card.x = beside.x
      } else {
        // as a card dropped there, by the column under the pointer
        card.x = l.column(for: Rect(x: px - w / 2, y: at.y, w: w, h: at.h))
        // the line above the pointer: above the card below a gap, and all of it above the lane's end
        card.y = max(l.y, min((y / g).rounded(.down) * g, l.y + l.h - at.h))
      }
    }
    cards.append(card)
    return card.id
  }

  /// `addCard`, then stacked, as if others' unfinished `by` were on this board; but in a lane below one it would push
  /// down, as that stays where its writer sees it. A lane reaches as far as theirs at its end do, which its height here
  /// does not tell before they are done: a card made below that end beside or on them is the lane's too, not a loose one
  /// drawn on them.
  @discardableResult
  public mutating func placeCard(x: Double, y: Double, pointer px: Double? = nil, heightOf: HeightOf, beside by: Beside) -> String {
    var y = y
    for l in lanes {
      var end = l.y + l.h
      // sorted from the top, so each may stand on the one before
      for o in by.board.cards where o.x + o.w / 2 > l.x && o.x + o.w / 2 < l.x + l.w && o.y >= l.y && o.y <= end {
        end = max(end, o.rect(height: by.heights[o.id]!).lineBelow)
      }
      if (px ?? x) > l.x && (px ?? x) < l.x + l.w && y >= l.y + l.h && y < end { y = l.y + l.h - 1 }
    }
    let own = lanes.count
    lanes += by.board.lanes
    let id = addCard(x: x, y: y, pointer: px, heightOf: heightOf, also: by.board.cards.map { $0.rect(height: by.heights[$0.id]!) })
    lanes.removeLast(lanes.count - own)
    stack(new: id, heightOf: heightOf, beside: by)
    return id
  }

  /// `placeCard`, but right below the card `place` was told of, or where that stood if it is gone, or at the lane's end;
  /// nil without the lane.
  public mutating func placeCard(at place: LanePlace, heightOf: HeightOf, beside by: Beside) -> String? {
    guard let l = lane(place.lane) else { return nil }
    var new = Card(id: newID(), x: l.x + place.dx, y: l.y + Metrics.stackTop - 1)
    let at = new.rect(height: 2 * Metrics.grid)
    let column = (place.after?.compactMap(card) ?? cards.sorted { $0.y > $1.y }).map { $0.rect(height: heightOf($0.id)) }
    let above = column.first { l.rect.takes($0) && $0.sharesColumn(with: at) }
    // just after its top: stacking orders by tops
    if let above { new.y = above.y + 1 }
    cards.append(new)
    stack(new: new.id, heightOf: heightOf, beside: by)
    return new.id
  }

  /// Where card `id` stands in its lane; nil for a loose one.
  func lanePlace(of id: String, heightOf: HeightOf) -> LanePlace? {
    guard let c = card(id), let l = lanes.first(where: { $0.rect.takes(c.rect(height: heightOf(id))) }) else { return nil }
    let r = c.rect(height: 0)
    let above = cards.filter { $0.y < c.y && $0.rect(height: 0).sharesColumn(with: r) && l.rect.takes($0.rect(height: heightOf($0.id))) }
    return LanePlace(lane: l.id, dx: c.x + (c.w - Metrics.cardWidth) / 2 - l.x, after: [id] + above.sorted { $0.y > $1.y }.map(\.id))
  }

  /// Stacks card `id` just made in, below others' unfinished `by` that it would lie on in a lane.
  private mutating func stack(new id: String, heightOf: HeightOf, beside by: Beside) {
    gravity(heightOf, beside: by)
    for o in by.board.cards {
      // the lanes as stacked by now: a full one has grown to take theirs
      let r = o.rect(height: by.heights[o.id]!)
      guard let i = cardIndex(id), r.intersects(cards[i].rect(height: heightOf(id))), (lanes + by.board.lanes).contains(where: { $0.rect.takes(r) }) else { continue }
      // just after its top: stacking orders by tops
      cards[i].y = o.y + 1
      gravity(heightOf, beside: by)
    }
  }

  public mutating func setText(_ id: String, _ text: String) {
    if let i = cardIndex(id) { cards[i].text = text }
  }

  public mutating func setNotes(_ id: String, _ notes: String) {
    if let i = cardIndex(id) { cards[i].notes = notes }
  }

  public mutating func setLaneTitle(_ id: String, _ title: String) {
    if let i = laneIndex(id) { lanes[i].title = title }
  }

  /// Ends editing card `id`: trailing whitespace goes, and a card blank on both sides is removed.
  public mutating func finishEdit(_ id: String) {
    guard let i = cardIndex(id) else { return }
    cards[i].text = cards[i].text.trimmingTrailingWhitespace()
    let notes = (cards[i].notes ?? "").trimmingTrailingWhitespace()
    cards[i].notes = notes.isEmpty ? nil : notes
    if cards[i].text.isEmpty && cards[i].notes == nil { cards.remove(at: i) }
  }

  /// With `room` the cards are held in a drag and the others make room for them; see `settle`.
  public mutating func moveCards(_ origins: [Origin], dx: Double, dy: Double, room: Room? = nil) {
    for o in origins {
      guard let i = cardIndex(o.id) else { continue }
      cards[i].x = snap(o.x + dx)
      cards[i].y = snap(o.y + dy)
    }
    if let room { settle(room.heightOf, held: Set(origins.map(\.id)), base: room.base, lead: room.lead) }
  }

  public mutating func setColor(_ ids: Set<String>, _ color: Int) {
    for i in cards.indices where ids.contains(cards[i].id) { cards[i].color = color }
  }

  public mutating func remove(_ ids: Set<String>) {
    cards.removeAll { ids.contains($0.id) }
    lanes.removeAll { ids.contains($0.id) }
  }

  @discardableResult
  public mutating func addLane(x: Double, y: Double) -> String {
    let lane = Lane(id: newID(), x: snap(x), y: snap(y))
    lanes.append(lane)
    return lane.id
  }

  /// Where the cards and lanes are.
  public func rects(_ heightOf: HeightOf) -> [Rect] { cards.map { $0.rect(height: heightOf($0.id)) } + lanes.map(\.rect) }

  /// The grid point nearest (`x`, `y`) where a `w` × `h` rect stays a grid clear of every card and lane, and of `also`.
  public func openSpot(w: Double, h: Double, near x: Double, _ y: Double, heightOf: HeightOf, also: [Rect] = []) -> (x: Double, y: Double) {
    Board.clearSpot(of: rects(heightOf) + also, w: w, h: h, near: x, y)
  }

  /// Where a new empty card with its top-left near (`x`, `y`) goes when no pointer says where: to the end of the lane there,
  /// or of the lane it would lie over, the nearer one, the left one if equal; else to the nearest open spot with `newCardRoom`, so that it covers no card once written either. As the web's `cardSpot` with none made yet.
  public func cardSpot(near x: Double, _ y: Double, heightOf: HeightOf) -> (x: Double, y: Double) {
    let at = Rect(x: snap(x), y: snap(y), w: Metrics.cardWidth, h: 2 * Metrics.grid)
    let px = x + Metrics.cardWidth / 2
    func off(_ l: Lane) -> Double { max(l.x - px, px - l.x - l.w, 0) }
    if let l = lanes.first(where: { $0.rect.takes(at) })
      ?? lanes.filter({ $0.rect.intersects(at) }).min(by: { (off($0), $0.x) < (off($1), $1.x) }) { return (l.column(for: at), l.y + l.h - at.h) }
    return openSpot(w: at.w, h: Metrics.newCardRoom, near: x, y, heightOf: heightOf)
  }

  /// The first place from `r` down with `newCardRoom`, a grid from every card and lane: `r`'s own if its card is gone. As
  /// the web's + goes below the last card made.
  func spot(below r: Rect, heightOf: HeightOf) -> (x: Double, y: Double) {
    let g = Metrics.grid, taken = rects(heightOf)
    var y = r.y
    while let t = taken.first(where: { $0.intersects(Rect(x: r.x, y: y - g, w: Metrics.cardWidth, h: Metrics.newCardRoom + 2 * g)) }) {
      y = ((t.y + t.h + g) / g).rounded(.up) * g
    }
    return (r.x, y)
  }

  /// Where card `copy`, which keeps what was typed into card `id`, goes, so that both can be read: in a lane right below
  /// it; else beside it, or where it stood if it is gone, or the clear place nearest to there. As the board may not be
  /// the one shown, heights are estimates, rather too tall.
  func copySpot(of id: String, _ copy: Card) -> (x: Double, y: Double) {
    // 26 letters of a usual text fill a line, wrapped fewer
    func tall(_ c: Card) -> Double {
      c.text.utf16.split(separator: 10, omittingEmptySubsequences: false).reduce(Metrics.grid) { $0 + Metrics.grid * max(1, (Double($1.count) / 20).rounded(.up)) }
    }
    let o = card(id), r = (o ?? copy).rect(height: tall(o ?? copy))
    // its top just after that one's: the lane stacks it next
    if let l = lanes.first(where: { $0.rect.takes(r) }) { return (r.x, min(r.y + Metrics.grid, l.y + l.h - Metrics.grid)) }
    let rest = Board(cards: cards.filter { $0.id != copy.id }, lanes: lanes)
    return rest.openSpot(w: copy.w, h: tall(copy), near: o == nil ? r.x : r.x + r.w + Metrics.grid, r.y) { tall(rest.card($0)!) }
  }

  /// The grid point nearest (`x`, `y`) where a `w` × `h` rect stays a grid clear of all `taken`; of two as near, the one
  /// further left, then up.
  static func clearSpot(of taken: [Rect], w: Double, h: Double, near x: Double, _ y: Double) -> (x: Double, y: Double) {
    let g = Metrics.grid
    func down(_ v: Double) -> Double { (v / g).rounded(.down) * g }
    func up(_ v: Double) -> Double { (v / g).rounded(.up) * g }
    // The nearest spot lies at (x, y) or against an item on each axis.
    let xs = Set([snap(x)] + taken.flatMap { [down($0.x - g - w), up($0.x + $0.w + g)] })
    let ys = Set([snap(y)] + taken.flatMap { [down($0.y - g - h), up($0.y + $0.h + g)] })
    let spots = xs.flatMap { px in ys.map { (x: px, y: $0) } }
      .sorted { (hypot($0.x - x, $0.y - y), $0.x, $0.y) < (hypot($1.x - x, $1.y - y), $1.x, $1.y) }
    return spots.first { s in !taken.contains { $0.intersects(Rect(x: s.x - g, y: s.y - g, w: w + 2 * g, h: h + 2 * g)) } }!
  }

  /// Lane `id`, let go lying on another lane, goes with its cards `carried` to the nearest place a grid clear of every
  /// other lane, as a loose pile finds one, and nothing else moves; lying on none it stays. `also` count as lanes: those
  /// others hold or make, where they are drawn.
  public mutating func clearLane(_ id: String, carrying carried: [String], also: [Rect] = []) {
    guard let li = laneIndex(id) else { return }
    let l = lanes[li], taken = lanes.indices.filter { $0 != li }.map { lanes[$0].rect } + also
    guard taken.contains(where: { $0.intersects(l.rect) }) else { return }
    let s = Board.clearSpot(of: taken, w: l.w, h: l.h, near: l.x, l.y)
    for i in cards.indices where carried.contains(cards[i].id) {
      cards[i].x += s.x - l.x
      cards[i].y += s.y - l.y
    }
    (lanes[li].x, lanes[li].y) = (s.x, s.y)
  }

  /// Where a new lane with its top-left near (`x`, `y`) goes: the first place right of the last lane `made` that is still
  /// there, or with none, right of the lane furthest right, tops level and a grid from every card and lane in its way;
  /// else the nearest open spot. Where a pointer says where, `view` is what it sees, and only a lane made counts, while
  /// seen in it.
  public func laneSpot(near x: Double, _ y: Double, after made: [String], in view: Rect? = nil, heightOf: HeightOf) -> (x: Double, y: Double) {
    let w = Metrics.laneWidth, h = Metrics.laneHeight, g = Metrics.grid
    let last = made.last(where: { lane($0) != nil }).flatMap(lane)
    let rightmost = view == nil ? lanes.min { (-($0.x + $0.w), $0.y) < (-($1.x + $1.w), $1.y) } : nil
    guard let l = last ?? rightmost, view.map(l.rect.seen) ?? true else { return openSpot(w: w, h: h, near: x, y, heightOf: heightOf) }
    let taken = cards.map { $0.rect(height: heightOf($0.id)) } + lanes.map(\.rect)
    var at = l.x
    while let t = taken.first(where: { $0.intersects(Rect(x: at - g, y: l.y, w: w + 2 * g, h: h)) }) {
      at = ((t.x + t.w + g) / g).rounded(.up) * g
    }
    return (at, l.y)
  }

  /// Moves lane `origin.id` by the snapped delta and carries `carried` with it.
  public mutating func moveLane(_ origin: Origin, cards carried: [Origin], dx: Double, dy: Double) {
    guard let li = laneIndex(origin.id) else { return }
    lanes[li].x = snap(origin.x + dx)
    lanes[li].y = snap(origin.y + dy)
    let ddx = lanes[li].x - origin.x
    let ddy = lanes[li].y - origin.y
    for o in carried {
      guard let i = cardIndex(o.id) else { continue }
      cards[i].x = o.x + ddx
      cards[i].y = o.y + ddy
    }
  }

  /// The most `l` may measure across (`wide`) or down, while it measures `other` the other way: to the grid line a grid
  /// short of the nearest of `taken` in its way, and no less than it measures now.
  static func laneRoom(_ l: Rect, wide: Bool, other: Double, taken: [Rect]) -> Double {
    let g = Metrics.grid
    var most = Double.infinity
    for t in taken {
      let (at, size, across, span, lAt, lAcross) = wide ? (t.x, t.w, t.y, t.h, l.x, l.y) : (t.y, t.h, t.x, t.w, l.y, l.x)
      // one nearer than a grid already, though not on it, is in the way only straight ahead
      let m = t.intersects(Rect(x: l.x - g, y: l.y - g, w: l.w + 2 * g, h: l.h + 2 * g)) && !t.intersects(l) ? 0 : g
      if across < lAcross + other + m && across + span > lAcross - m && at + size > lAt - m {
        most = min(most, ((at - g - lAt) / g).rounded(.down) * g)
      }
    }
    return max(wide ? l.w : l.h, most)
  }

  /// Lane `id`, its corner dragged to `w` × `h`, takes that size on the grid, no less than the least, and stops a grid
  /// short of each other lane in its way, as a lane let go keeps clear of them: it widens as far as it may at the length
  /// it has, then lengthens as far as it may at that width, from the size it has, so the side that met a lane first stays
  /// the one that is stopped, and one step that meets a lane's corner both ways goes on above it, widening. Smaller it
  /// always gets, but no narrower than `carried.fit`, on the grid: a grid wider than its widest card; narrower
  /// than that as the drag began, no narrower than it began, so that it is not changed by a touch and can go back there.
  /// Its length stops for no card: let go, it grows to its stack. Lying on a lane, it grows no further; nearer than a
  /// grid to one but not on it, no further toward it. Its cards `carried` go along, each centred in the column under where it stood, as one let go there lands, so that
  /// they and those made or let go in it later stand in one column; at the width it began with they stand where they
  /// stood. Nothing else moves. `also` count as lanes: those others hold or make, where they are drawn. Gives the size
  /// to draw it at, off the grid under the pointer and no further than it may grow.
  @discardableResult
  public mutating func resizeLane(_ id: String, w: Double, h: Double, also: [Rect] = [], carrying carried: Carried? = nil) -> Vector? {
    guard let i = laneIndex(id) else { return nil }
    let taken = lanes.indices.filter { $0 != i }.map { lanes[$0].rect } + also
    let least = Metrics.laneMin, g = Metrics.grid
    let fits = max(least, min(carried?.w ?? 0, ((carried?.fit ?? 0) / g).rounded(.up) * g))
    let sw = max(fits, snap(w)), sh = max(least, snap(h))
    // again while it changes: shorter, it may widen past what stopped it
    var was = (-1.0, -1.0)
    while was != (lanes[i].w, lanes[i].h) {
      was = (lanes[i].w, lanes[i].h)
      lanes[i].w = min(sw, Board.laneRoom(lanes[i].rect, wide: true, other: lanes[i].h, taken: taken))
      lanes[i].h = min(sh, Board.laneRoom(lanes[i].rect, wide: false, other: lanes[i].w, taken: taken))
    }
    for o in carried?.cards ?? [] {
      guard let c = cardIndex(o.id) else { continue }
      cards[c].x = lanes[i].w == carried!.w ? o.x : lanes[i].column(for: Rect(x: o.x, y: o.y, w: cards[c].w, h: 0))
    }
    let dw = min(max(fits, w), Board.laneRoom(lanes[i].rect, wide: true, other: lanes[i].h, taken: taken))
    return Vector(dx: dw, dy: min(max(least, h), Board.laneRoom(lanes[i].rect, wide: false, other: dw, taken: taken)))
  }

  public func cardsInLane(_ id: String, heightOf: HeightOf) -> [Card] {
    guard let lane = lane(id) else { return [] }
    return cards.filter { lane.rect.takes($0.rect(height: heightOf($0.id))) }
  }

  /// What a drag of lane `id`'s corner, `w` wide as it began, carries: the cards the lane has on this board, the one the
  /// drag began on with others' changes since, but those of `taken`, which another holds or writes in and which stay
  /// where that one sees them. It fits them a grid wider than the widest, so that its border shows on both sides of one
  /// its column centres, and reaching to the end of each that stays.
  public func carry(_ id: String, w: Double, heightOf: HeightOf, taken: Set<String> = []) -> Carried {
    let all = cardsInLane(id, heightOf: heightOf), cards = all.filter { !taken.contains($0.id) }, x = lane(id)?.x ?? 0
    let fit = all.map { max($0.w + Metrics.grid, taken.contains($0.id) ? $0.x + $0.w - x : 0) }.max() ?? 0
    return Carried(w: w, cards: cards.map { Origin(id: $0.id, x: $0.x, y: $0.y) }, fit: max(0, fit))
  }

  public func cardsInRect(_ r: Rect, heightOf: HeightOf) -> [Card] {
    cards.filter { r.intersects($0.rect(height: heightOf($0.id))) }
  }
}

extension String {
  func trimmingTrailingWhitespace() -> String {
    var s = Substring(self)
    while let last = s.last, last.isWhitespace { s.removeLast() }
    return String(s)
  }
}
