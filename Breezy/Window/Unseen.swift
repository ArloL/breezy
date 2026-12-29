import AppKit
import BreezyKit

extension Notification.Name {
  static let newsChanged = Notification.Name("BreezyNewsChanged")
}

/// Shows what the other added or changed since on the board of one window, as the web app's (web/unseen.ts): a mark on each
/// such card, and a button that says how many are out of view and leads to them. The lists say it of every board.
@MainActor final class Unseen {
  private unowned let board: BoardViewController
  let button = NewCardsButton()
  private let visit = Visit()
  private var begun = false
  /// When the board's space had last synced as the visit began.
  private var cycle: Date?
  private var movedAt = -Double.infinity
  private var looking: DispatchWorkItem?
  private var at = Double.infinity
  /// Where the button has the view glide.
  private var led: WayBack.View?
  /// Where it last did, and when.
  private var stop: WayBack.View?
  private var ledAt = -Double.infinity
  /// How many cards with something unseen are out of view.
  private var outside = 0
  /// The cards marked that were out of view as they were selected.
  private var selectedAway: Set<String> = []
  /// What was selected, and which card showed its back, when last told.
  private var had: (selection: Set<String>, turned: String?) = ([], nil)

  init(_ board: BoardViewController) {
    self.board = board
    button.isHidden = true
    button.target = self
    button.action = #selector(next)
    board.canvas.onDoing = { [weak self] in self?.selected() }
    board.scrollView.onFind = { [weak self] in
      self?.visit.untap()
      self?.showButton()
    }
  }

  private var canvas: CanvasView { board.canvas }
  private var group: Spaces.Group? { Library.shared.spaces.group(of: board.boardID) }

  /// The board has opened, or the app comes or goes.
  func begin() {
    begun = true
    visit.begin()
    had = (canvas.selection, canvas.turned)
    cycle = group?.engine.lastSynced
    seen([.new(board.boardID)])
    refresh()
  }

  /// The window leaves the board.
  func end() {
    begun = false
    looking?.cancel()
  }

  /// The records changed, or what was seen of them, here or in another window.
  func refresh() {
    guard begun, let group else { return }
    // what comes now happened before the visit, or with no one here to watch it
    let unwatched = group.space != nil && group.engine.lastSynced == cycle || canvas.window?.isKeyWindow != true
    let store = group.store
    let news = store.newCards(on: board.boardID).map(News.new) + store.changes(on: board.boardID, held: visit.held).map(News.changed)
    visit.now(news, unwatched: unwatched) { !store.stands($0) }
    draw()
    if visit.left > 0 { soon() }
  }

  /// Others' presence changed: what they let go of may have changed, and is looked at from now.
  func held() {
    let now = Set(canvas.presence.taken.keys)
    guard now != visit.held else { return }
    visit.held = now
    refresh()
  }

  /// The view moves: each frame, so no more than noted.
  func moved() {
    guard visit.left > 0 else { return }
    // not by the button's glide
    if !stays { visit.untap() }
    movedAt = systemUptime()
    visit.moved()
    soon()
  }

  /// Looks at what is in view in `ms`, unless it does before.
  func soon(_ ms: Double = Visit.rest) {
    let then = systemUptime() + ms
    guard begun, !visit.marked.isEmpty, then < at else { return }
    looking?.cancel()
    at = then
    let work = DispatchWorkItem { [weak self] in self?.look() }
    looking = work
    DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: work)
  }

  private func look() {
    at = .infinity
    let t = systemUptime()
    if board.scrollView.animating { return soon() }
    if t - movedAt < Visit.rest { return soon(Visit.rest - (t - movedAt)) }
    led = nil
    // one the keys selected out of view has come into it
    select(selectedAway)
    let shows = tagSight(), faces = facing(), keyed = canvas.window?.isKeyWindow == true
    seen(visit.look(t) { keyed && shows($0.id) && faces($0) })
    draw()
    if visit.tapped(t), keyed, stays { next() }
    if let due = visit.due { soon(max(0, due - t)) }
  }

  /// Where the view is, or gets once it has glided.
  private var there: WayBack.View {
    if let led, board.scrollView.animating { return led }
    return canvas.wayBack.goal()
  }

  /// Whether that is where the button last led.
  private var stays: Bool {
    guard let stop else { return false }
    let v = there
    return abs(stop.x - v.x) < 1 && abs(stop.y - v.y) < 1 && abs(stop.zoom - v.zoom) < 0.01
  }

  /// Whether the board looks still, its spring still going its last fraction of a point.
  private var looksStill: Bool {
    let v = there, o = canvas.showing.origin, z = Double(canvas.zoom)
    return hypot(o.x - v.x, o.y - v.y) * z < 1 && abs(z - v.zoom) < 0.001
  }

  /// Which cards are in view, too far out to read or not if `far`.
  private func sight(far: Bool = false) -> (String) -> Bool {
    let zoom = far ? Visit.legible : there.zoom
    return sight { Visit.inView($0, in: $1, zoom: zoom) }
  }

  /// Which cards are in view with their tags, clear of the button. It covers none where it would show for that alone.
  private func tagSight() -> (String) -> Bool {
    let zoom = there.zoom
    func clear(of over: Rect?) -> (String) -> Bool {
      sight { Visit.inView($0, in: $1, zoom: zoom) && Visit.tagInView($0, in: $1, under: over) }
    }
    let shows = clear(of: nil)
    guard button.shows, !away(shows).isEmpty else { return shows }
    let clip = board.view.convert(board.scrollView.contentView.frame, from: board.scrollView), f = button.frame
    return clear(of: Rect(x: f.minX - clip.minX, y: clip.maxY - f.maxY, w: f.width, h: f.height))
  }

  /// Which cards `sees` takes, by where they are on the screen and what of that shows the board.
  private func sight(_ sees: @escaping (Rect, Rect) -> Bool) -> (String) -> Bool {
    let b = canvas.shown, v = there, area = canvas.wayBack.area(), canvas = canvas
    return { id in
      guard let r = b.card(id).map(canvas.drawnRect) else { return false }
      return sees(Rect(x: (r.x - v.x) * v.zoom, y: (r.y - v.y) * v.zoom, w: r.w * v.zoom, h: r.h * v.zoom), area)
    }
  }

  /// Whether the side news is about is the one that shows, with the text it is about.
  private func facing() -> (News) -> Bool {
    let b = canvas.shown, turned = canvas.turned
    return { news in
      guard case .changed(let look) = news else { return true }
      return b.card(look.id).map { Look($0, back: $0.id == turned) == look } ?? false
    }
  }

  /// The cards the button leads to, by which are in view.
  private func away(_ shows: (String) -> Bool) -> [String] { visit.away(shows, faces: facing()) }

  /// One selects, turns a card, or begins or ends writing.
  private func selected() {
    guard begun else { return }
    visit.untap()
    var now = canvas.selection.subtracting(had.selection)
    if let id = canvas.turned, id != had.turned { now.insert(id) }
    had = (canvas.selection, canvas.turned)
    select(selectedAway.union(now))
    draw()
    // a side turned up is in view from now
    if visit.left > 0 { soon() }
  }

  /// What of `ids` is selected was seen, on the side that shows, but for what ⌘A takes in out of view. Only as one selects
  /// it or turns its back up: what comes to a card left selected may find no one there, and a front that turns back up, as
  /// at a click on another card, may never have been in view.
  private func select(_ ids: Set<String>) {
    let ids = ids.intersection(canvas.selection), marked = visit.marked.filter { ids.contains($0.id) }
    selectedAway = []
    guard !marked.isEmpty else { return }
    let news = marked.filter(facing()), shows = sight(far: true), shown = news.filter { shows($0.id) }
    selectedAway = Set(news.map(\.id)).subtracting(shown.map(\.id))
    seen(visit.select(shown))
    if !selectedAway.isEmpty { soon() }
  }

  private func seen(_ news: [News]) {
    guard !news.isEmpty, let store = group?.store else { return }
    var ids: [String] = [], looks: [Look] = []
    for n in news {
      switch n {
      case .new(let id): ids.append(id)
      case .changed(let look): looks.append(look)
      }
    }
    guard !looks.isEmpty || ids.contains(where: store.state.unseen.contains) else { return }
    store.seen(ids)
    store.looked(looks)
    Library.shared.newsChanged()
  }

  private func draw() {
    let tags = visit.tags(turned: canvas.turned)
    if canvas.tags != tags { canvas.tags = tags }
    outside = visit.left == 0 ? 0 : away(tagSight()).count
    showButton()
    guard outside > 0 else { return }
    // it may have come over a tag
    outside = away(tagSight()).count
    showButton()
  }

  /// Not while one writes, has something selected or looks for something.
  private func showButton() {
    let show = outside > 0 && !canvas.writing && canvas.selection.isEmpty && !board.scrollView.isFindBarVisible
    button.show(show ? outside : 0, above: board.view.convert(board.scrollView.contentView.frame, from: board.scrollView))
  }

  /// Whether there is one out of view to lead to, also while the button is away.
  var leads: Bool { begun && visit.left > 0 && !away(tagSight()).isEmpty }

  /// Glides to the next new or changed card out of view: to its middle, or its tag if there is no room for all of it, and
  /// in to 100 % from too far out to read it. What it leads on from was seen. A click before one can have seen where it last
  /// led would leave a card behind to come back to: it waits until one can, or as the board glides, or as a double click's
  /// second, does nothing.
  @objc func next() {
    let v = there, t = systemUptime()
    if stays, !visit.tap(t, looks: looksStill && t - ledAt >= NSEvent.doubleClickInterval * 1000) {
      return soon(visit.due.map { max(0, $0 - t) } ?? Visit.rest)
    }
    if canvas.window?.isKeyWindow == true { seen(visit.pass(t, tagSight())) }
    let area = canvas.wayBack.area(), b = canvas.shown, canvas = canvas
    let rect = { (id: String) in b.card(id).map(canvas.drawnRect) }
    let mid = Point(x: area.x + area.w / 2, y: area.y + area.h / 2)
    let id = visit.next(away(tagSight()), from: Point(x: v.x + mid.x / v.zoom, y: v.y + mid.y / v.zoom)) { id in
      rect(id).map { Point(x: $0.x + $0.w / 2, y: $0.y + $0.h / 2) }
    }
    guard let id, let r = rect(id) else { return }
    board.touched = true
    let z = v.zoom < Visit.legible ? 1 : v.zoom
    let at = Visit.leadTo(w: r.w * z, h: r.h * z, in: area), to = WayBack.View(x: r.x - at.x / z, y: r.y - at.y / z, zoom: z)
    canvas.core.flight.note(.decision, "reveal", ["path": .string("new"), "pan": .array([.number(((v.x - to.x) * z).rounded()), .number(((v.y - to.y) * z).rounded())]), "zoom": .number(z)])
    canvas.wayBack.stay()
    glide(to: to)
    (stop, ledAt) = (to, t)
    moved()
    draw()
  }

  private func glide(to: WayBack.View) {
    let scroll = board.scrollView, z = Double(canvas.zoom), o = canvas.showing.origin
    if abs(to.zoom - z) < 0.01 {
      scroll.finishZoom()
      scroll.springScroll(to: NSPoint(x: to.x, y: to.y))
      // it may lie past the board as it is now
      canvas.fitBoard()
    } else {
      // about the one point that stands still
      let still = NSPoint(x: (to.x * to.zoom - o.x * z) / (to.zoom - z), y: (to.y * to.zoom - o.y * z) / (to.zoom - z))
      scroll.springMagnification(to: to.zoom, centeredAt: canvas.clipPoint(still))
    }
    led = to
  }
}

/// "2 new ›", at the foot of the board.
final class NewCardsButton: NSButton {
  private var shown = 0
  var shows: Bool { shown > 0 }
  /// The board, which scrolls and zooms under it.
  weak var under: NSResponder?

  init() {
    super.init(frame: .zero)
    setButtonType(.momentaryPushIn)
    controlSize = .large
    font = .systemFont(ofSize: NSFont.systemFontSize, weight: .medium)
    image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 11, weight: .semibold))
    imagePosition = .imageTrailing
    if #available(macOS 26, *) {
      bezelStyle = .glass
      borderShape = .capsule
    } else {
      bezelStyle = .push
    }
    toolTip = "Show next new card"
    setAccessibilityIdentifier("next-new")
    autoresizingMask = [.minXMargin, .maxXMargin, .maxYMargin]
    alphaValue = 0
  }

  required init?(coder: NSCoder) { fatalError() }

  /// Says that `n` are out of view, at the foot of `area`; gone with none.
  func show(_ n: Int, above area: NSRect) {
    if n > 0 {
      if n != shown {
        title = "\(n) new"
        setAccessibilityLabel("\(n) new, show next new card")
      }
      let s = fittingSize
      frame = NSRect(x: (area.midX - s.width / 2).rounded(), y: area.minY + 16, width: s.width, height: s.height)
    }
    let was = shown
    shown = n
    guard (was > 0) != (n > 0) else { return }
    if n > 0 { isHidden = false }
    NSAnimationContext.runAnimationGroup { c in
      c.duration = Spring.reduced ? 0 : 0.2
      animator().alphaValue = n > 0 ? 1 : 0
    } completionHandler: { [weak self] in
      MainActor.assumeIsolated { if self?.shown == 0 { self?.isHidden = true } }
    }
  }

  override func hitTest(_ point: NSPoint) -> NSView? { shown > 0 ? super.hitTest(point) : nil }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func scrollWheel(with event: NSEvent) { under?.scrollWheel(with: event) }
  override func magnify(with event: NSEvent) { under?.magnify(with: event) }
  override func smartMagnify(with event: NSEvent) { under?.smartMagnify(with: event) }
}
