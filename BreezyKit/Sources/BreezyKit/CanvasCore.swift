import Foundation

/// A point on the board, in world points.
public struct Point: Equatable, Sendable {
  public var x: Double
  public var y: Double

  public init(x: Double, y: Double) {
    self.x = x
    self.y = y
  }
}

/// A distance on the board, in world points.
public struct Vector: Equatable, Sendable {
  public var dx: Double
  public var dy: Double

  public init(dx: Double = 0, dy: Double = 0) {
    self.dx = dx
    self.dy = dy
  }

  public static let zero = Vector()
}

/// The cards or lane a drag holds, and how far they are drawn from where the board keeps them.
public struct Grip: Equatable, Sendable {
  public var ids: Set<String> = []
  public var offset = Vector.zero
  /// A resized lane's size beyond the grid.
  public var growth = Vector.zero

  public init() {}
}

/// A press that may become a drag, in world points.
public struct Drag {
  public enum Kind: Sendable { case cards, lane, resize, marquee }
  public var kind: Kind
  public var id: String?
  public var start: Point
  public var origins: [Origin] = []
  public var laneOrigin: Origin?
  public var size = Vector.zero
  public var base: Set<String> = []
  public var room: Room?
  /// What its click opens.
  public var link: String?
  public var moved = false
  /// While another window is in a gesture: what the press took, for the drag to begin on once it moves.
  var waits: Hit?
}

/// What shows under a point: a card, else a lane's corner or header, else the board.
public struct Hit: Sendable {
  public var card: String?
  public var lane: String?
  public var corner = false
  public var link: String?
  /// Where each card showed, from where a drag takes it.
  var places: [String: Origin] = [:]
}

/// What the Mac does with a mouse on the board: which item a press hits, what a drag moves, and where it lands. Points
/// are in the world; the app turns events into calls here and draws what this holds.
@MainActor public final class CanvasCore {
  public let model: BoardModel
  /// This canvas among the board's.
  public let view = BoardModel.View()
  public var board: Board { model.board }

  /// What someone else holds, which can't be selected, moved or edited.
  public var taken: () -> Set<String> = { [] }
  /// What the app draws: the board, with others' changes over it.
  public var shown: () -> Board
  /// Others' live edits of the board, from the app.
  public var overlay: () -> [String: LiveFields] = { [:] }
  /// How tall a card another is writing in is drawn, by what is typed so far; a line and a half more than its lines, as the
  /// web's fake view has it.
  public var tallOf: (Card) -> Double = { Double(1 + $0.text.split(separator: "\n", omittingEmptySubsequences: false).count) * Metrics.grid }
  /// The zoom, for the distance a press must move to become a drag.
  public var zoom: () -> Double = { 1 }
  /// A card's front height, which stacking uses for turned cards too.
  public var heightOf: HeightOf = { _ in 2 * Metrics.grid }
  /// Where the view looks, for the scene.
  public var camera: () -> Scene.Camera = { Scene.Camera(x: 0, y: 0, zoom: 1) }
  /// Where card `c` is drawn; a turned card shows its back.
  public var drawnRect: (Card) -> Rect
  /// Whether a card's editor is open, or a lane being renamed.
  public var editing: () -> Bool = { false }
  /// What the link drawn at a point of a card opens; nil where there is none.
  public var linkAt: (Card, Point) -> String? = { _, _ in nil }
  public var openLink: (String) -> Void = { _ in }
  /// Turns a card over, or puts it back with nil; the app animates it.
  public var turn: (String?) -> Void
  public var onDoubleClick: (Point) -> Void = { _ in }
  /// Asks the space to hold these ids for the gesture starting.
  public var hold: (Set<String>) -> Void = { _ in }
  /// After the selection changes.
  public var onSelection: () -> Void = {}
  /// What the pointer holds moved off the grid while the board stayed put.
  public var onFloat: () -> Void = {}
  /// Cards landed where a drag dropped them.
  public var onLand: () -> Void = {}
  /// Cards, or a lane, were let go: where each was under the pointer, before it took its place.
  public var onDrop: ([Origin]) -> Void = { _ in }

  public var selection: Set<String> = [] {
    didSet {
      let t = taken()
      if !selection.isDisjoint(with: t) { selection.subtract(t) }
      if !selection.isEmpty { losing = nil }
      guard selection != oldValue else { return }
      if let last = reached.last { rested = last }
      let new = selection.subtracting(oldValue)
      reached = new.count > 1 ? [] : reached.filter(selection.contains) + new
      if !new.isEmpty { keyed = true }
      onSelection()
    }
  }
  /// What was selected one by one, the last from which an arrow goes on.
  private(set) var reached: [String] = []
  /// The last of those before the selection changed.
  private(set) var rested: String?

  /// Whether a key selected or moved something since the pointer last moved; a press that selects clears it.
  var keyed = false

  /// An arrow came to `id`, which is selected.
  func reach(_ id: String) { reached = reached.filter { $0 != id } + [id] }
  /// The card showing its back.
  public var turned: String? {
    didSet {
      if turned != oldValue, !finding { beforeFind = nil }
      if turned != oldValue { flight.note(.transition, "turn", ["from": oldValue.map(JSONValue.string) ?? .null, "to": turned.map(JSONValue.string) ?? .null]) }
    }
  }
  /// What was turned before Find turned another side up; nil when it has not, or its person has turned or written since.
  private var beforeFind: String??
  private var finding = false
  /// While what Find turned turns back: the board goes to no back for that.
  public private(set) var endingFind = false
  /// What it saw and decided, for whoever debugs it, as the web app's App keeps it.
  public let flight = Flight()
  /// Cards lifted by a drag: above the others, a little larger.
  public var raised: Set<String> = [] { didSet { view.raised = raised } }
  /// What the pointer holds, which follows it exactly; the board keeps it on the grid, where it lands on release.
  public var held = Grip() { didSet { view.grip = held } }
  /// What the pointer holds, here or in another window on the board, for drawing.
  public var gripped: Grip { held.ids.isEmpty ? model.acting?.grip ?? held : held }
  public var lifted: Set<String> { raised.isEmpty ? model.acting?.raised ?? raised : raised }
  public var drag: Drag?
  /// What was cut last and the clicks since, and the board those here are on.
  public var lastCut = LastCut()
  public var boardID: () -> String? = { nil }
  /// The click that a press under way is, unless it becomes a drag.
  private var clicking: Click?
  /// Of the system's click count, what makes no double-click: all up to the last press that added or took.
  private var uncounted = 0
  /// The selection box being drawn.
  public private(set) var marquee: Rect?
  /// Where a press or a move, pressed or not, last left the pointer; nil off the board.
  public private(set) var pointer: Point?
  /// The card under the pointer, for Space; found afresh, as a drag moves cards under a still pointer.
  public var hovered: String? { pointer.flatMap { card(at: $0)?.id } }

  public init(model: BoardModel) {
    self.model = model
    shown = { model.board }
    drawnRect = { _ in Rect(x: 0, y: 0, w: 0, h: 0) }
    turn = { _ in }
    // each step ends stacked as this core measures, until a binding stacks as its view does
    if model.restack == nil {
      model.restack = { [weak self, unowned model] b in
        if let self { b.gravity(heightOf, beside: model.beside) }
      }
    }
    // a turned card at its back's size, as the app draws it: as wide as a back is, and a title and its notes tall, 12
    // lines at least, as the web's fake view has it
    drawnRect = { [unowned self] c in
      guard c.id == turned else { return c.rect(height: heightOf(c.id)) }
      let lines = 1 + (c.notes ?? "").split(separator: "\n", omittingEmptySubsequences: false).count
      return Rect(x: c.x, y: c.y, w: Metrics.backWidth, h: max(Metrics.backMinHeight, Double(lines + 2) * Metrics.grid))
    }
    turn = { [unowned self] in turned = $0 }
    model.add(view)
    view.finish = { [weak self] in self?.release() }
    shown = { [unowned self] in drawn() }
  }

  /// The board as drawn: the model's with others' live edits over it. What stands below a card another is writing in,
  /// making or moving in a lane stands below it on this screen alone, as nothing of it is in the model, the store or
  /// what is sent (#645).
  public func drawn() -> Board {
    let o = overlay(), tall = board.tall(o, measure: tallOf)
    var b = board.overlaid(o)
    if !tall.isEmpty { b.makeRoom(tall, heightOf: heightOf, held: gripped.ids, was: board.unmade(o)) }
    return b
  }

  /// The room a drag of cards `ids` by `lead` has on `b`, the board as it began or as others left it since: among the
  /// cards as drawn, so that a card lands where it is let go.
  private func room(_ ids: Set<String>, by lead: String?, on b: Board) -> Room {
    var b = b
    let tall = b.tall(overlay(), measure: tallOf), heightOf = heightOf
    guard !tall.isEmpty else { return Room(base: b.layout(excluding: ids), heightOf: heightOf, lead: lead) }
    b.makeRoom(tall, heightOf: heightOf, held: ids)
    var r = Room(base: b.layout(excluding: ids), heightOf: { tall[$0] ?? heightOf($0) }, lead: lead)
    r.live = true
    return r
  }

  /// The board as drawn for the cards `ids` held here to be let go on, and its heights; nil when it is the model's.
  /// Without what others move, which is no neighbour to land by.
  private func landing(_ ids: Set<String>) -> (Board, HeightOf)? {
    let o = overlay(), tall = board.tall(o, measure: tallOf), heightOf = heightOf
    guard !tall.isEmpty else { return nil }
    var b = board.overlaid(o)
    b.makeRoom(tall, heightOf: heightOf, held: ids, was: board.unmade(o))
    b.cards.removeAll { o[$0.id]?["pos"] != nil }
    return (b, { tall[$0] ?? heightOf($0) })
  }

  /// The room of card drag `d`, made again while another writes in a card, as what stands below that goes with it.
  private func roomNow(_ d: Drag) -> Room? {
    d.room?.live == true || !board.tall(overlay(), measure: tallOf).isEmpty ? room(Set(d.origins.map(\.id)), by: d.id, on: model.start ?? board) : d.room
  }

  // MARK: new cards

  /// A card with its top left at `p`, as one step begun here; `shownHeight` is how tall each card is drawn.
  public func placeCard(at p: Point, pointer px: Double? = nil, shownHeight: HeightOf) -> String {
    model.begin()
    var id = ""
    let heightOf = heightOf
    model.beside = Beside(shown(), over: board, heightOf: shownHeight)
    model.update { id = $0.placeCard(x: p.x, y: p.y, pointer: px, heightOf: heightOf, beside: model.beside) }
    return id
  }

  /// Where the card written in, `writing`, else the one selected, stands, if seen in `view`, for the next to go right
  /// below it; for a lane instead, its end, in the column nearest the middle of `view`. Asked before the
  /// writing ends, as a card left blank is then gone.
  public func nextPlace(writing: String?, in view: Rect) -> NextPlace? {
    guard let id = writing ?? (drag == nil && selection.count == 1 ? selection.first : nil) else { return nil }
    if let l = shown().lane(id) {
      let middle = Rect(x: view.x + (view.w - Metrics.cardWidth) / 2, y: l.y, w: Metrics.cardWidth, h: 0)
      return l.rect.seen(in: view) ? .lane(LanePlace(lane: id, dx: l.column(for: middle) - l.x)) : nil
    }
    guard let c = shown().card(id), drawnRect(c).seen(in: view) else { return nil }
    return board.lanePlace(of: id, heightOf: heightOf).map { .lane($0) } ?? .below(drawnRect(c))
  }

  /// A card at `next`, as one step begun here; without one, or its lane, in the middle of a view centred
  /// at `c`, covering none.
  public func placeCard(below next: NextPlace?, near c: Point, shownHeight: HeightOf) -> String {
    if case .below(let r) = next { return placeCard(loose: shown().spot(below: r, heightOf: shownHeight), shownHeight: shownHeight) }
    guard case .lane(let place) = next, board.lane(place.lane) != nil else { return placeCard(near: c, shownHeight: shownHeight) }
    model.begin()
    var id = ""
    let heightOf = heightOf
    model.beside = Beside(shown(), over: board, heightOf: shownHeight)
    model.update { id = $0.placeCard(at: place, heightOf: heightOf, beside: model.beside)! }
    return id
  }

  /// A card in the middle of a view centred at `c`, covering none.
  public func placeCard(near c: Point, shownHeight: HeightOf) -> String {
    placeCard(loose: shown().cardSpot(near: c.x - Metrics.cardWidth / 2, c.y - Metrics.grid, heightOf: shownHeight), shownHeight: shownHeight)
  }

  private func placeCard(loose s: (x: Double, y: Double), shownHeight: HeightOf) -> String {
    // a lane takes a card by the column under its middle
    placeCard(at: Point(x: s.x, y: s.y), pointer: s.x + Metrics.cardWidth / 2, shownHeight: shownHeight)
  }

  // MARK: hits

  public func card(at p: Point) -> Card? { card(at: p, in: board) }

  private func card(at p: Point, in b: Board) -> Card? {
    if let t = turned, let c = b.card(t), drawnRect(c).contains(p.x, p.y) { return c }
    return b.cards.last { $0.id != turned && drawnRect($0).contains(p.x, p.y) }
  }

  /// What a press at `p` takes, as it shows now.
  public func hit(at p: Point) -> Hit {
    let b = shown()
    var h = Hit(card: card(at: p, in: b)?.id, places: Dictionary(b.cards.map { ($0.id, Origin(id: $0.id, x: $0.x, y: $0.y)) }) { $1 })
    h.link = link(at: p)
    // a lane by its corner or header, top first, as its body is the board's and hides no lane under it
    if h.card == nil, let l = b.lanes.last(where: { $0.rect.contains(p.x, p.y) && (Self.hitsCorner($0, p) || p.y < $0.y + Metrics.laneHeader) }) {
      (h.lane, h.corner) = (l.id, Self.hitsCorner(l, p))
    }
    return h
  }

  /// What a click at `p` opens: an address on a card, but not under the corner that turns it, nor on a card someone else holds,
  /// nor during an edit, which it only ends.
  public func link(at p: Point) -> String? {
    guard !editing(), let c = card(at: p, in: shown()), !hitsFold(c, p), !taken().contains(c.id) else { return nil }
    return linkAt(c, p)
  }

  public func lane(at p: Point) -> Lane? { board.lanes.last { $0.rect.contains(p.x, p.y) } }

  /// The corner every card has, which a double-click turns.
  public func hitsFold(_ c: Card, _ p: Point) -> Bool {
    let r = drawnRect(c)
    return r.contains(p.x, p.y) && p.x > r.x + r.w - Metrics.fold && p.y > r.y + r.h - Metrics.fold
  }

  /// The resize corner of lane `l`.
  public static func hitsCorner(_ l: Lane, _ p: Point) -> Bool { p.x > l.x + l.w - 20 && p.y > l.y + l.h - 20 }

  /// How far what the pointer holds floats off the grid, as this device draws it.
  public var floating: Records.Floating? {
    switch drag?.kind {
    case .cards?, .lane?: .moved(held.offset.dx, held.offset.dy)
    case .resize?: .resized(held.growth.dx, held.growth.dy)
    default: nil
    }
  }

  /// Where a zoom by factor `by`, asked for by a key or the menu, holds still in `view`: at what is selected, and the card
  /// or lane being written in; nil with none of it in view.
  public func zoomPoint(in view: Rect, by: Double, writing: String?) -> Point? {
    let b = shown(), mine = { [selection] (id: String) in selection.contains(id) || id == writing }
    return Rect.zoomPoint(b.cards.filter { mine($0.id) }.map(drawnRect) + b.lanes.filter { mine($0.id) }.map(\.rect), in: view, by: by)
  }

  // MARK: gestures

  /// A press at `p` takes `seen`, what showed there before the press ended an edit: the merge that waited for its end can
  /// have moved another card there. What went with the end, as a card left blank, leaves the board.
  public func press(at p: Point, on seen: Hit? = nil, clickCount: Int = 1, shift: Bool = false, option: Bool = false) {
    losing = nil
    if clickCount == 1 { uncounted = 0 }
    let clicks = clickCount - uncounted
    // on the screen, as the web app notes a press, not on the board
    let cam = camera()
    flight.note(.input, "press", ["x": .number((p.x * cam.zoom + cam.x).rounded()), "y": .number((p.y * cam.zoom + cam.y).rounded()),
                                  "clicks": .number(Double(clicks))])
    pointer = p
    defer { keyed = false }
    let seen = seen ?? hit(at: p)
    take(seen, at: p, clickCount: clicks, shift: shift, option: option)
    // a double-click's first was one already, and what it does may have changed the board
    guard clicks != 2 else { return }
    if drag == nil { clicked(at: p, on: seen.card ?? seen.lane) } else { clicking = click(at: p, on: seen.card ?? seen.lane) }
  }

  /// A click at `p`, as cards cut before it need it; nil with none cut.
  private func click(at p: Point, on id: String?) -> Click? {
    guard lastCut.clip != nil else { return nil }
    let o = overlay(), b = shown()
    return b.clicked(p, on: id) { id in o[id] == nil ? heightOf(id) : b.card(id).map(tallOf) ?? heightOf(id) }
  }

  /// Notes a click at `p`, or on the free board there, for the cards cut.
  public func clicked(at p: Point, on id: String? = nil) { note(click(at: p, on: id)) }

  private func note(_ k: Click?) {
    if let k, let board = boardID() { lastCut.clicks[board] = k }
  }

  /// With another window in a gesture a press only selects: its drag begins once it moves, as only that ends what goes on
  /// there.
  private func waits(_ kind: Drag.Kind, _ id: String, at p: Point, on seen: Hit, link: String? = nil) -> Bool {
    guard model.elsewhere(view) else {
      model.act(view)
      return false
    }
    drag = Drag(kind: kind, id: id, start: p, link: link, waits: seen)
    return true
  }

  private func take(_ seen: Hit, at p: Point, clickCount: Int = 1, shift: Bool = false, option: Bool = false) {
    let hit = seen.card.flatMap(board.card), handle = seen.lane.flatMap(board.lane)
    // as seen, not as the board has it: what the other has only just made is theirs before it is on this board
    if let id = seen.card ?? seen.lane, taken().contains(id) {
      if clickCount > 1 { refuse(id, at: ProcessInfo.processInfo.systemUptime) }
      // or ⌫ and the colour keys would go on to what was selected before
      if !shift { selection = [] }
      return
    }
    if let t = turned, hit?.id != t { turn(nil) }
    if clickCount == 2 {
      guard let c = hit, hitsFold(c, p) else { return onDoubleClick(p) }
      selection = [c.id]
      return turn(turned == c.id ? nil : c.id)
    }
    if let c = hit {
      if shift {
        selection.formSymmetricDifference([c.id])
        uncounted += clickCount
        return
      }
      if option {
        selection = Set(board.pile(c.id, heightOf: heightOf))
      } else if !selection.contains(c.id) {
        selection = [c.id]
      }
      if waits(.cards, c.id, at: p, on: seen, link: option ? nil : seen.link) { return }
      let held = board.cards.filter { selection.contains($0.id) }
      model.begin { [weak self] b in
        guard let self, let d = drag, let p = pointer else { return }
        drag!.room = room(Set(d.origins.map(\.id)), by: d.id, on: b)
        if d.moved { b.moveCards(d.origins, dx: p.x - d.start.x, dy: p.y - d.start.y, room: drag!.room) }
      }
      hold(Set(held.map(\.id)))
      drag = Drag(kind: .cards, id: c.id, start: p, origins: held.map { seen.places[$0.id] ?? Origin(id: $0.id, x: $0.x, y: $0.y) },
                  room: room(Set(held.map(\.id)), by: c.id, on: board), link: option ? nil : seen.link)
      return
    }
    if let l = handle {
      if seen.corner {
        selection = [l.id]
        if waits(.resize, l.id, at: p, on: seen) { return }
        // with its cards, which go along as it widens: others see them go, and take none meanwhile
        let carried = carried(l.id, w: l.w, on: board).cards
        model.begin()
        hold(Set([l.id] + carried.map(\.id)))
        drag = Drag(kind: .resize, id: l.id, start: p, origins: carried, size: Vector(dx: l.w, dy: l.h))
        return
      }
      if shift {
        uncounted += clickCount
        selection.formSymmetricDifference([l.id])
        return
      }
      selection = [l.id]
      let carried = board.cardsInLane(l.id, heightOf: heightOf).map { Origin(id: $0.id, x: $0.x, y: $0.y) }
      if carried.contains(where: { taken().contains($0.id) }) { return }
      if waits(.lane, l.id, at: p, on: seen) { return }
      model.begin()
      hold(Set([l.id] + carried.map(\.id)))
      drag = Drag(kind: .lane, id: l.id, start: p, origins: carried, laneOrigin: Origin(id: l.id, x: l.x, y: l.y))
      return
    }
    if !shift { selection = [] }
    drag = Drag(kind: .marquee, start: p, base: selection)
  }

  /// Carries the drag to world point `p`.
  public func dragged(to p: Point) {
    defer { keyed = false }
    if !planted("stale-hover") { pointer = p }
    if let d = drag, let seen = d.waits, hypot(p.x - d.start.x, p.y - d.start.y) * zoom() > 3 {
      model.act(view)
      take(seen, at: d.start)
    }
    guard var d = drag, d.waits == nil else { return }
    let dx = p.x - d.start.x
    let dy = p.y - d.start.y
    // a box starts on any move, as the web app draws one there
    if !d.moved && hypot(dx, dy) * zoom() > (d.kind == .marquee ? 0 : 3) {
      d.moved = true
      // named as the web app names a drag's action; a box's ids are those it adds to
      let action = switch d.kind { case .cards: "move"; case .lane: "lane"; case .resize: "resize"; case .marquee: "marquee" }
      let ids = d.kind == .marquee ? d.base.count : selection.count
      flight.note(.transition, "drag", ["action": .string(action), "ids": .number(Double(ids))])
      switch d.kind {
      case .cards:
        raised = Set(d.origins.map(\.id))
        held.ids = raised
      case .lane: held.ids = Set([d.id!] + d.origins.map(\.id))
      case .resize: held.ids = Set([d.id!] + d.origins.map(\.id))
      case .marquee: break
      }
    }
    drag = d
    if d.kind == .marquee {
      let r = Rect(x: min(d.start.x, p.x), y: min(d.start.y, p.y), w: abs(dx), h: abs(dy))
      marquee = r
      // where they are drawn, and as tall as another has typed them
      let b = shown(), tall = board.tall(overlay(), measure: tallOf)
      selection = d.base.union(b.cardsInRect(r, heightOf: { tall[$0] ?? self.heightOf($0) }).map(\.id))
      return
    }
    guard d.moved else { return }
    // what the pointer holds follows it exactly, set before the board's change lays it out
    func offset(_ o: Origin, _ x: Double?, _ y: Double?) -> Vector {
      guard let x, let y else { return .zero }
      return Vector(dx: o.x + dx - x, dy: o.y + dy - y)
    }
    let before = (board, held)
    switch d.kind {
    case .cards:
      let o = d.origins[0]
      let room = roomNow(d)
      drag?.room = room
      model.update {
        $0.moveCards(d.origins, dx: dx, dy: dy, room: room)
        held.offset = offset(o, $0.card(o.id)?.x, $0.card(o.id)?.y)
      }
    case .lane:
      guard let o = d.laneOrigin else { break }
      model.update {
        $0.moveLane(o, cards: d.origins, dx: dx, dy: dy)
        held.offset = offset(o, $0.lane(o.id)?.x, $0.lane(o.id)?.y)
      }
    case .resize:
      guard let id = d.id else { break }
      // stopped a grid short of another lane, where that is drawn, and floating no further
      let also = lanesBeside(id), carried = carried(id, w: d.size.dx, on: model.start ?? board)
      model.update {
        if let to = $0.resizeLane(id, w: d.size.dx + dx, h: d.size.dy + dy, also: also, carrying: carried), let l = $0.lane(id) {
          held.growth = Vector(dx: to.dx - l.w, dy: to.dy - l.h)
        }
      }
    case .marquee: break
    }
    if board == before.0 && held != before.1 {
      onFloat()
      model.gripped(view)
    }
  }

  /// The cards lane `id`, `w` wide as the drag of its corner began, had on `start`, the board that drag began on, others'
  /// changes since included: all but those another holds or writes in, which stay where that one sees them.
  func carried(_ id: String, w: Double, on start: Board) -> Carried {
    start.carry(id, w: w, heightOf: heightOf, taken: taken())
  }

  /// Where the lanes but `id` are drawn: those others hold or make too, which the board has elsewhere or not yet.
  func lanesBeside(_ id: String) -> [Rect] { shown().lanes.filter { $0.id != id }.map(\.rect) }

  public func release() {
    guard let d = drag else { return }
    flight.note(.input, "release")
    defer { keyed = false }
    // a box that only slipped was a click too
    let slipped = marquee.map { hypot($0.w, $0.h) * zoom() <= 3 } ?? false
    drag = nil
    marquee = nil
    if !d.moved || slipped { note(clicking) }
    let off = held.offset
    // what was held springs from the pointer to its place on the grid
    raised = []
    held = Grip()
    defer { if d.moved { model.gripped(view) } }
    switch d.kind {
    case _ where d.waits != nil:
      if d.kind == .cards, let id = d.id { selection = [id] }
      open(d.link)
    case .cards:
      if d.moved, let room = roomNow(d) {
        let ids = Set(d.origins.map(\.id)), start = model.start, at = landing(ids)
        let was = board.cards.filter { ids.contains($0.id) }.map { Origin(id: $0.id, x: $0.x + off.dx, y: $0.y + off.dy) }
        model.update {
          if let at, let start { $0.landDrawn(ids, on: at.0, tall: at.1, start: start, heightOf: heightOf, lead: room.lead) } else { $0.land(ids, room: room) }
        }
        onLand()
        model.end("Move")
        onDrop(was)
      } else {
        if let id = d.id { selection = [id] }
        model.end("Move")
      }
      if !d.moved { open(d.link) }
    case .lane:
      let at = d.laneOrigin.flatMap { board.lane($0.id) }
      // let go on another lane it moves clear of it, but not let go where it was: lanes that overlap already stay
      if let o = d.laneOrigin, let l = board.lane(o.id), l.x != o.x || l.y != o.y {
        let also = lanesBeside(o.id)
        model.update { $0.clearLane(o.id, carrying: d.origins.map(\.id), also: also) }
      }
      // a loose card the lane came over now belongs to it: the step's end stacks it
      model.end("Move Lane")
      if let at { onDrop([Origin(id: at.id, x: at.x, y: at.y)]) }
    case .resize:
      // as every other device shows it: no shorter than its stack, a loose card it now takes in at its place, and again
      // while it grows, as it may grow over more
      if d.moved {
        model.update {
          var h = 0.0
          while let now = $0.lane(d.id!)?.h, now > h {
            h = now
            $0.gravity(heightOf, beside: model.beside)
          }
        }
      }
      model.end("Resize Lane")
    case .marquee: break
    }
  }

  private func open(_ link: String?) {
    guard let link else { return }
    flight.note(.input, "link")
    openLink(link)
  }

  /// How far the view goes after cards, or a lane, let go at `was`, as the web app's `followDrop`, in screen points:
  /// `area` is what it shows of the board at `zoom`, there.
  public func followDropShift(_ was: [Origin], in area: Rect, zoom z: Double) -> Vector {
    let b = shown()
    var rest: [Rect] = [], held: [Rect] = [], lane = false
    for w in was {
      let l = b.lane(w.id)
      guard let r = l?.rect ?? b.card(w.id).map(drawnRect) else { continue }
      lane = lane || l != nil
      rest.append(Rect(x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z))
      held.append(Rect(x: w.x * z, y: w.y * z, w: r.w * z, h: r.h * z))
    }
    guard let r = Rect.around(rest), let h = Rect.around(held) else { return Vector() }
    return r.followDropShift(from: h, in: area, step: Metrics.grid * z, whole: lane)
  }

  /// How far the view goes after an undo or redo of the board `was`, as the web app's `showChange`, in screen points:
  /// `area` is what it shows of the board at `zoom`, there. Nothing while any of what changed shows; else to all of it,
  /// or, where that doesn't fit, to the one nearest the middle.
  public func stepShift(from was: Board, in area: Rect, zoom z: Double) -> Vector {
    let now = board
    // what came, went or reads otherwise says more than what moved, and of that what moved farthest, not what it pushed
    var edited: [Rect] = [], moved: [(r: Rect, by: Double)] = [], lanes: [Rect] = []
    var cards = Dictionary(was.cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for c in now.cards {
      let o = cards.removeValue(forKey: c.id)
      if o == nil || o!.text != c.text || o!.notes != c.notes || o!.color != c.color { edited.append(drawnRect(c)) }
      else if let o, o.x != c.x || o.y != c.y { moved.append((drawnRect(c), hypot(c.x - o.x, c.y - o.y))) }
    }
    edited += cards.values.map { Rect(x: $0.x, y: $0.y, w: $0.w, h: tallOf($0)) }
    var old = Dictionary(was.lanes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for l in now.lanes {
      guard let o = old.removeValue(forKey: l.id) else {
        edited.append(l.rect)
        continue
      }
      if o.title != l.title { edited.append(Rect(x: l.x, y: l.y, w: l.w, h: Metrics.laneHeader)) }
      else if o.rect != l.rect { lanes.append(l.rect) }
    }
    edited += old.values.map(\.rect)
    let far = (moved.map(\.by).max() ?? 0) - Metrics.grid
    let changed = (!edited.isEmpty ? edited : !moved.isEmpty ? moved.filter { $0.by >= far }.map(\.r) : lanes)
      .map { Rect(x: $0.x * z, y: $0.y * z, w: $0.w * z, h: $0.h * z) }
    // by half, of the thing or of the screen
    func along(_ at: Double, _ size: Double, _ from: Double, _ room: Double) -> Bool {
      min(at + size, from + room) - max(at, from) >= min(size, room) / 2
    }
    guard let all = Rect.around(changed),
          !changed.contains(where: { along($0.x, $0.w, area.x, area.w) && along($0.y, $0.h, area.y, area.h) }) else { return Vector() }
    func off(_ r: Rect) -> Double { hypot(r.x + r.w / 2 - area.x - area.w / 2, r.y + r.h / 2 - area.y - area.h / 2) }
    let fits = all.w <= area.w - 32 && all.h <= area.h - 32
    return (fits ? all : changed.min { off($0) < off($1) }!).revealShift(in: area)
  }

  /// Find shows a match on card `id`, on its back or its front.
  public func turnForFind(_ id: String, back: Bool) {
    guard back != (turned == id) else { return }
    let before = beforeFind ?? .some(turned)
    turnFinding(back ? id : nil)
    beforeFind = before
  }

  /// Find closed: what it turned turns back. The card it had turned over, if there is one.
  @discardableResult public func endFind() -> String? {
    guard let before = beforeFind else { return nil }
    let was = turned
    endingFind = true
    turnFinding(before.flatMap { board.card($0)?.id })
    endingFind = false
    beforeFind = nil
    return was == turned ? nil : was
  }

  private func turnFinding(_ id: String?) {
    finding = true
    turn(id)
    finding = false
  }

  /// A card is written on: what is turned now stays so.
  public func keepTurned() { beforeFind = nil }

  /// The pointer moved to `p` without a press, or left the board with nil.
  public func hover(at p: Point?) { (pointer, keyed) = (p, false) }

  // MARK: keys

  /// What someone else holds that was double-clicked to edit it: what its person types then goes nowhere.
  public private(set) var refused: String?
  /// When a key last came, the edit was refused, or the other let go of it.
  private var typed = 0.0

  func refuse(_ id: String, at t: Double) {
    (refused, typed) = (id, t)
    flight.note(.transition, "edit refused", ["id": .string(id)])
  }

  public func endRefusal() { refused = nil }

  /// Someone else let go of `ids` at `t`.
  public func letGo(_ ids: Set<String>, at t: Double) {
    if let refused, ids.contains(refused) { typed = t }
  }

  /// Whether key `code`, pressed at `t`, goes nowhere after a refused edit. Esc and the arrows end that, Esc going nowhere
  /// itself; so does a pause of 2 s once the other has let go, so that a sentence being typed runs no shortcut.
  public func swallows(code: UInt16, at t: Double) -> Bool {
    guard let id = refused else { return false }
    let arrow = (123...126).contains(code)
    if arrow || !taken().contains(id) && t - typed >= 2 {
      refused = nil
      return false
    }
    typed = t
    if code == 53 { refused = nil }
    return true
  }

  /// What the board's key L types on a Latin layout, where the layout's own letter is another script's, by its place; else
  /// `chars`.
  public static func latin(_ chars: String, code: UInt16) -> String {
    // past Latin's letters, and short of the private ones AppKit names its arrows and function keys by
    guard let c = chars.unicodeScalars.first?.value, (0x370..<0x1E00).contains(c) else { return chars }
    return code == 37 ? "l" : chars
  }

  /// A key on the board, by AppKit's key code or by character; false when the board does not take it.
  @discardableResult public func key(code: UInt16, chars: String) -> Bool {
    switch (code, chars) {
    case (49, _): turnCard()
    case (53, _): if let d = drag, d.moved { cancel() } else if turned != nil { turn(nil) } else { (selection, losing) = ([], nil) }
    case (51, _), (117, _): deleteSelection()
    default: return false
    }
    return true
  }

  /// Space: turns over the card under the pointer, else the selected one; turns back the one in hand. After a key what is
  /// selected counts, until the pointer moves.
  public func turnCard() {
    let ids = Array(selection)
    let id = (keyed && !ids.isEmpty ? nil : hovered) ?? (ids.count == 1 && board.card(ids[0]) != nil ? ids[0] : nil)
    turn(id == turned ? nil : id)
  }

  /// Turns over the one card selected, wherever the pointer is; with none, turns back the one in hand.
  public func turnSelected() { turn(selectedCard == turned ? nil : selectedCard) }

  /// The card selected, when it is all that is; nil during a drag.
  public var selectedCard: String? {
    guard drag == nil, selection.count == 1 else { return nil }
    return selection.first.flatMap(board.card)?.id
  }

  /// Whether a key with `chars` types something into a text; so does one with none, a dead key, which waits for the next.
  /// Return, Tab, Esc, the arrows and function keys don't.
  public static func types(_ chars: String) -> Bool {
    guard let c = chars.unicodeScalars.first else { return true }
    return c.properties.generalCategory != .control && !(0xF700..<0xF8FF).contains(c.value)
  }

  /// The card selected until someone else took it, which they still have, with nothing done since: what is typed is meant
  /// for it, not for the board.
  public var lost: String? {
    guard selection.isEmpty, drag == nil, let losing, taken().contains(losing) else { return nil }
    return losing
  }
  private var losing: String?

  /// Someone else takes `ids`, which are selected here no longer.
  public func lose(_ ids: Set<String>) {
    guard !selection.isDisjoint(with: ids) else { return }
    losing = selectedCard
    selection.subtract(ids)
  }

  /// The card that a key typed at `t` opens for writing, the one selected; nil, and what is typed goes nowhere, while
  /// someone else has it, as after a double-click.
  public func opens(at t: Double) -> String? {
    guard let id = selectedCard ?? lost else { return nil }
    guard taken().contains(id) else { return id }
    refuse(id, at: t)
    losing = nil
    return nil
  }

  public func deleteSelection() { delete(selection) }

  /// Nothing during a drag, whose step it would end.
  public func delete(_ ids: Set<String>) {
    let ids = ids.subtracting(taken())
    guard drag == nil, !ids.isEmpty else { return }
    model.act(view)
    if let t = turned, ids.contains(t) { turned = nil }
    model.begin()
    model.update { $0.remove(ids) }
    model.end("Delete")
    selection.subtract(ids)
  }

  /// What a menu asked for on `id` is about: all that is selected if that is, else it alone.
  public func meant(by id: String) -> Set<String> { selection.contains(id) ? selection : [id] }

  /// The selected cards as a clip, nil when none is a card.
  public func copySelection(board id: String) -> Clip? { copy(selection, board: id) }

  public func copy(_ ids: Set<String>, board id: String) -> Clip? {
    guard let c = board.clip(board: id, ids: ids, heightOf: heightOf) else { return nil }
    lastCut.clip = nil
    flight.note(.transition, "copy", ["ids": .number(Double(c.cards.count))])
    return c
  }

  /// Copies the selected cards and removes them, lanes staying.
  public func cutSelection(board id: String) -> Clip? {
    guard selection.contains(where: { board.card($0) != nil }) else { return nil }
    model.act(view)
    guard !model.inGesture, let c = copySelection(board: id) else { return nil }
    let ids = Set(c.cards.map(\.id))
    if let t = turned, ids.contains(t) { turned = nil }
    model.begin()
    model.update { $0.remove(ids) }
    model.end("Cut")
    lastCut.clip = c
    selection = []
    flight.note(.transition, "cut", ["ids": .number(Double(ids.count))])
    return c
  }

  /// Puts `clip`, if cut, where one clicked since, else near `centre` or by where it stood, and selects the copies; nothing during a drag. A loose copy keeps clear of
  /// what others have not finished too, where it is drawn, and stays there whatever becomes of that.
  public func paste(_ clip: Clip, board id: String, centre: Point) {
    model.act(view)
    guard !model.inGesture else { return }
    turned = nil
    var ids: [String] = []
    let o = overlay(), b = shown(), also = b.cards.map { $0.rect(height: o[$0.id] == nil ? heightOf($0.id) : tallOf($0)) } + b.lanes.map(\.rect)
    let click = boardID().flatMap { lastCut.click(on: $0, since: clip) }
    model.perform("Paste") { ids = $0.paste(clip, board: id, centre: centre, click: click, heightOf: heightOf, also: also) }
    guard !ids.isEmpty else { return }
    flight.note(.transition, "paste", ["ids": .number(Double(ids.count))])
    selection = Set(ids)
  }

  /// One card of `text`, copied in another app, where a card pasted from another board goes: in the clear space nearest
  /// `centre`, in no lane.
  public func paste(text: String, board id: String, centre: Point) {
    let k = Card(id: "", x: 0, y: 0, text: text)
    paste(Clip(board: id + " ", cards: [ClipCard(id: "", x: 0, y: 0, w: k.w, h: tallOf(k), text: text, color: k.color)]), board: id, centre: centre)
  }

  public func setColor(_ color: Int) { setColor(color, of: selection) }

  public func setColor(_ color: Int, of ids: Set<String>) {
    let ids = ids.subtracting(taken())
    guard !ids.isEmpty else { return }
    model.act(view)
    model.perform("Colour") { $0.setColor(ids, color) }
  }

  /// Someone else got there first with `ids`: a drag holding any of them goes back as it began. False when no drag
  /// holds them.
  @discardableResult public func refused(_ ids: Set<String>) -> Bool {
    guard let d = drag, d.kind != .marquee,
          !ids.isDisjoint(with: held.ids.union(d.origins.map(\.id)).union([d.id].compactMap { $0 })) else { return false }
    cancel()
    return true
  }

  /// Ends the drag, putting the board back as it began.
  public func cancel() {
    guard let d = drag else { return }
    drag = nil
    marquee = nil
    raised = []
    held = Grip()
    if d.kind == .marquee { selection = d.base } else if d.waits == nil { model.cancel() }
    if d.moved { model.gripped(view) }
  }
}

/// What a device shows of its board, the same in both languages, for tests that drive one device and look at another.
public struct Scene: Codable, Equatable, Sendable {
  public struct Item: Codable, Equatable, Sendable {
    public var id: String
    public var x: Double
    public var y: Double
    public var w: Double
    public var h: Double
    public var selected: Bool
    public var held: Bool
    /// Cards only: lifted by a drag.
    public var raised: Bool?
    public var color: Int?
    public var text: String?
    public var title: String?
  }

  /// Where the view looks: the screen point of the world's origin, and the zoom.
  public struct Camera: Codable, Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var zoom: Double

    public init(x: Double, y: Double, zoom: Double) {
      self.x = x
      self.y = y
      self.zoom = zoom
    }
  }

  public var cards: [Item]
  public var lanes: [Item]
  public var turned: String?
  public var marquee: Rect?
  public var camera: Camera

  enum CodingKeys: String, CodingKey { case cards, lanes, turned, marquee, camera }

  public init(cards: [Item], lanes: [Item], turned: String?, marquee: Rect?, camera: Camera) {
    self.cards = cards
    self.lanes = lanes
    self.turned = turned
    self.marquee = marquee
    self.camera = camera
  }

  /// `turned` and `marquee` as null when there is none, as the web has them.
  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(cards, forKey: .cards)
    try c.encode(lanes, forKey: .lanes)
    try c.encode(turned, forKey: .turned)
    try c.encode(marquee, forKey: .marquee)
    try c.encode(camera, forKey: .camera)
  }
}

extension Rect: Codable {
  enum CodingKeys: String, CodingKey { case x, y, w, h }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.init(x: try c.decode(Double.self, forKey: .x), y: try c.decode(Double.self, forKey: .y),
              w: try c.decode(Double.self, forKey: .w), h: try c.decode(Double.self, forKey: .h))
  }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(x, forKey: .x)
    try c.encode(y, forKey: .y)
    try c.encode(w, forKey: .w)
    try c.encode(h, forKey: .h)
  }
}

extension CanvasCore {
  /// Where each item is drawn: what the pointer holds floats off the grid.
  public var scene: Scene {
    let cards = board.cards.map { c in
      var r = drawnRect(c)
      let isHeld = held.ids.contains(c.id)
      if isHeld {
        r.x += held.offset.dx
        r.y += held.offset.dy
      }
      return Scene.Item(id: c.id, x: r.x, y: r.y, w: r.w, h: r.h, selected: selection.contains(c.id), held: isHeld,
                        raised: raised.contains(c.id), color: c.color, text: c.text)
    }
    let lanes = board.lanes.map { l in
      let isHeld = held.ids.contains(l.id)
      let (o, g) = isHeld ? (held.offset, held.growth) : (.zero, .zero)
      return Scene.Item(id: l.id, x: l.x + o.dx, y: l.y + o.dy, w: l.w + g.dx, h: l.h + g.dy, selected: selection.contains(l.id),
                        held: isHeld, title: l.title)
    }
    return Scene(cards: cards, lanes: lanes, turned: turned, marquee: marquee, camera: camera())
  }
}
