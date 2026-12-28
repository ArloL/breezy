import AppKit
import BreezyKit
import Network

extension Notification.Name {
  static let boardsChanged = Notification.Name("BreezyBoardsChanged")
  static let peopleChanged = Notification.Name("BreezyPeopleChanged")
  static let syncStatusChanged = Notification.Name("BreezySyncStatusChanged")
}

/// The boards on this Mac: their groups, each with its file and sync engine, and the open board windows.
@MainActor final class Library {
  static var shared: Library!
  let spaces: Spaces
  private var timer: Timer?
  private let path = NWPathMonitor()
  /// The interfaces and gateways of the network last seen; nil before the first or while there is none.
  private var pathSeen: String?
  private var pathStarted = false
  private var liveTimer: Timer?
  /// From the notice that the Mac will sleep to the one that it woke, no window counts as showing.
  private var asleep = false
  private var peopleSeen = ""
  /// The changed cards someone else has, by space.
  private var changedHeld: [ObjectIdentifier: Set<String>] = [:]
  /// Boards whose windows are closing, so that the close's own flush can't close them again.
  private var closing: Set<String> = []
  /// When what gestures hold is let go.
  private let holds = GestureHolds()
  private var collabs: [ObjectIdentifier: Collab] = [:]
  var places: Places

  init(directory: URL) throws {
    places = Places(file: directory.appendingPathComponent("places.plist"))
    let direct: @MainActor () -> PeerTransport = { WebPeerTransport() }
    spaces = try Spaces(directory: directory, me: Self.me(), peerTransport: DebugLaunch.direct ? direct : nil)
    spaces.onChange = { [weak self] group, boards, remote in self?.changed(group, boards, remote: remote) }
    spaces.onStatus = { _ in NotificationCenter.default.post(name: .syncStatusChanged, object: nil) }
    spaces.onError = { NSApp.presentError($0) }
    spaces.onStepLost = { NSSound.beep() }
    spaces.flushLocal = { [weak self] in self?.documents.forEach { $0.binding.flush() } }
    spaces.onLive = { [weak self] g in self?.liveChanged(g) }
    spaces.onRefused = { [weak self] g, ids in
      for d in self?.documents ?? [] where g.store.title(of: d.boardID) != nil { for c in d.canvases { c.refused(ids) } }
    }
    liveTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        for g in self.spaces.spaces { self.collab(g).tick() }
        self.updateLive()
      }
    }
    for name in [NSWindow.didBecomeKeyNotification, NSWindow.didChangeOcclusionStateNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.updateLive() }
      }
    }
    timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.poll() }
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.spaces.retryAll() }
    }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.sleep() }
    }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.asleep = false
        self?.spaces.retryAll(changed: true)
        self?.updateLive()
      }
    }
    // a network that comes back or changes leaves sockets and requests on the old one dead, often without a word
    path.pathUpdateHandler = { [weak self] p in
      // one network change brings several updates, as addresses and DNS come; only other interfaces or gateways count
      let key = p.status == .satisfied ? (p.availableInterfaces.map(\.name) + p.gateways.map { "\($0)" }).joined(separator: " ") : nil
      MainActor.assumeIsolated {
        guard let self, key != self.pathSeen || !self.pathStarted else { return }
        // the first says how the network is at the start
        if self.pathStarted && key != nil { self.spaces.retryAll(changed: true) }
        self.pathSeen = key
        self.pathStarted = true
      }
    }
    path.start(queue: .main)
  }

  /// The window that shows no board; there is one at most, as `open` takes it for the next board, and only a last window
  /// loses its board and stays.
  private(set) var boardless: BoardWindowController?

  /// A board window closes. Its controller goes after it.
  func closed(_ wc: BoardWindowController) {
    DispatchQueue.main.async { [weak self, weak wc] in
      if let self, let wc, wc === boardless, wc.window?.isVisible == false, wc.window?.isMiniaturized == false { boardless = nil }
    }
  }

  var windows: [BoardWindowController] { documents.flatMap(\.boardWindows) + [boardless].compactMap { $0 } }

  /// The key window, else the one furthest in front, else one in the Dock.
  var front: BoardWindowController? {
    let all = windows
    return ([NSApp.keyWindow, NSApp.mainWindow].compactMap { $0 } + NSApp.orderedWindows).lazy
      .compactMap { w in all.first { $0.window === w } }.first ?? all.first
  }

  /// The board whose window was in front last.
  var shownLast: String? {
    get { UserDefaults.standard.string(forKey: "BreezyShownLast") }
    set { UserDefaults.standard.set(newValue, forKey: "BreezyShownLast") }
  }

  /// Brings a board window forward: the front one, else a new one with the board shown last, or with none.
  @discardableResult
  func showWindow() -> BoardWindowController {
    let wc: BoardWindowController
    if let front { wc = front } else if let last = shownLast.flatMap({ open($0, display: false) }) { wc = last } else {
      wc = BoardWindowController()
      boardless = wc
      wc.show(nil)
    }
    if wc.window?.isMiniaturized == true { wc.window?.deminiaturize(nil) }
    wc.showWindow(nil)
    return wc
  }

  var documents: [BoardDocument] { NSDocumentController.shared.documents.compactMap { $0 as? BoardDocument } }

  /// Each space's status, prefixed by its name, for the Breezy menu.
  var statusLines: [String] {
    spaces.groups.filter { $0.space != nil }.flatMap { g in (g.engine.status.lines() + [g.live?.directStatus].compactMap { $0 }).map { "\(g.name) — \($0)" } }
  }

  /// The group whose name the front window's list marks, else its board's, else On this device.
  var currentGroup: Spaces.Group {
    let wc = front
    return (wc?.listShown == true ? wc?.list.markedGroup : nil) ?? wc?.boardID.flatMap { spaces.group(of: $0) } ?? spaces.local
  }

  /// Makes a board in `group` and shows it in `window`, by default the front one, its name ready to be typed.
  func newBoard(in group: Spaces.Group, window: BoardWindowController? = nil) {
    let id = group.store.createBoard(title: "New Board")
    guard let wc = open(id, in: window ?? front) else { return }
    wc.board?.fetched = true
    wc.listShown = true
    wc.list.rename(id)
  }

  /// Names board `id` for its person, a step of the board that `window` shows, where they did it.
  func rename(_ id: String, _ title: String, from window: BoardWindowController?) {
    spaces.renameBoard(id, title, in: window?.history)
  }

  /// Names `group`'s space, a step of the board in front.
  func rename(_ group: Spaces.Group, _ name: String) { spaces.rename(group, name, in: front?.history) }

  /// Deletes board `id` for its person, what was typed on it last included. `window`, where they asked for it, goes on to
  /// the next board in the list, else the one before, when it showed this one.
  func delete(_ id: String, in group: Spaces.Group, from window: BoardWindowController? = nil) {
    if let window, window.boardID == id {
      let all = spaces.groups.flatMap { $0.store.boards.map(\.id) }, i = all.firstIndex(of: id) ?? 0
      if let next = (all[i...] + all[..<i].reversed()).first(where: { $0 != id }) { open(next, in: window) }
    }
    if let d = documents.first(where: { $0.boardID == id }) { end(d) }
    group.store.deleteBoard(id)
  }

  /// Closes `doc`, whose board goes, and its windows, unless there is no other: the front one stays, with no board.
  private func end(_ doc: BoardDocument) {
    guard windows.count == doc.boardWindows.count, let wc = doc.front else { return doc.close() }
    boardless = wc
    doc.removeWindowController(wc)
    doc.close()
    wc.show(nil)
  }

  func syncNow() { spaces.syncAll() }

  /// Every 5 s while a board or a list of them shows.
  private func poll() {
    if visibleWindows.contains(where: { ($0.windowController as? BoardWindowController).map { $0.boardID != nil || $0.listShown } == true }) {
      spaces.syncAll(polling: true)
    }
  }

  private var visibleWindows: [NSWindow] {
    // a scenario drives the windows as a person looking at them would, whether or not the screen shows them
    asleep ? [] : DebugLaunch.control != nil ? NSApp.windows : NSApp.isHidden ? [] : NSApp.windows.filter { $0.occlusionState.contains(.visible) }
  }

  /// Before quitting: ends edits, writes every group and, the windows gone, gives what is unsent `sendLimit` to go out;
  /// the rest goes at the next launch.
  func quit() {
    for d in documents {
      for c in d.canvases { c.endEditing() }
      // a board has one place, the front window's
      for wc in d.boardWindows where wc !== d.front { wc.board?.keepPlace() }
      d.front?.board?.keepPlace()
      d.binding.flush()
    }
    // a board's name being typed in a list
    for wc in windows { wc.list.endRename() }
    spaces.saveNow()
    let unsent = spaces.spaces.filter { !$0.store.pending.isEmpty }.map { collab($0).quit() }
    guard !unsent.isEmpty else { return }
    for w in NSApp.windows { w.orderOut(nil) }
    // its alert would hold up the quit, and a logout
    spaces.onError = nil
    runOn(unsent)
    spaces.saveNow()
  }

  /// Before the Mac sleeps, which waits for this to return: what is unsent gets `sendLimit` to go out, edits staying
  /// open; the rest goes once it wakes.
  private func sleep() {
    asleep = true
    for d in documents { d.binding.flush() }
    runOn(spaces.spaces.filter { !$0.store.pending.isEmpty }.compactMap { collab($0).sleep() })
  }

  /// Runs the app until `sending` is done, for `sendLimit` at most.
  private func runOn(_ sending: [Task<Void, Never>]) {
    guard !sending.isEmpty else { return }
    var done = false
    Task {
      for t in sending { await t.value }
      done = true
    }
    let end = Date(timeIntervalSinceNow: Self.sendLimit)
    // a mode in which the main queue runs, but not the timers of `init`
    while !done, end.timeIntervalSinceNow > 0 { RunLoop.main.run(mode: .modalPanel, before: end) }
  }

  /// A push and its announcement take two round trips, or four on a connection to open first: enough at 200 ms each.
  private static let sendLimit: TimeInterval = 1

  /// A change in `group`: its boards' windows follow, and all its windows retitle when its name changed.
  func changed(_ group: Spaces.Group, _ boards: Set<String>, remote: Bool) {
    let renamed = group.space.map { boards.contains($0) } ?? false
    for d in documents where !closing.contains(d.boardID) {
      let mine = boards.contains(d.boardID)
      guard mine || (renamed && group.store.title(of: d.boardID) != nil) else { continue }
      if mine {
        if group.store.title(of: d.boardID) == nil {
          closing.insert(d.boardID)
          end(d)
          closing.remove(d.boardID)
          continue
        }
        if remote {
          d.writing?.staying { d.binding.pull() } ?? d.binding.pull()
          for wc in d.boardWindows { wc.board?.arrived() }
        } else {
          for wc in d.boardWindows { wc.board?.touched = true }
        }
      }
      for wc in d.boardWindows { wc.synchronizeWindowTitleWithDocumentName() }
    }
    // after the windows, as the edit a closing one ends writes what was typed last
    if !boards.filter({ group.store.rescue($0) != nil }).isEmpty {
      tell(Told.boardDeleted, on: showWindow().window)
    }
    newsChanged()
    NotificationCenter.default.post(name: .boardsChanged, object: nil)
  }

  /// What is new changed, by what came or by what was seen here: every window's marks follow, and the lists.
  func newsChanged() {
    for wc in windows {
      wc.board?.unseen.refresh()
      wc.showNew()
    }
    NotificationCenter.default.post(name: .newsChanged, object: nil)
  }

  /// Whether anything is new but on board `id`.
  func newElsewhere(than id: String?) -> Bool {
    spaces.spaces.contains { g in g.store.boards.contains { $0.id != id && g.news(on: $0.id) != nil } }
  }

  /// Says what its person could not know, on `window`. Return doesn't close it, as they may be typing on, not looking;
  /// Esc does. A board's sheet waits until its window has the keys, as it would take them from whatever has them: another
  /// window, a dialog, another app.
  private func tell(_ told: (title: String, message: String), on window: NSWindow?, then closed: (() -> Void)? = nil) {
    guard let window else { return }
    let alert = NSAlert()
    alert.messageText = told.title
    alert.informativeText = told.message
    alert.addButton(withTitle: "OK").keyEquivalent = "\u{1b}"
    let show: () -> Void = { alert.beginSheetModal(for: window) { _ in closed?() } }
    if let board = window.windowController as? BoardWindowController, !window.isKeyWindow { board.whenKey.append(show) } else { show() }
  }

  /// Shows board `id` in `window`, which leaves its own for it, else in the one without a board, else in a new one,
  /// whatever other windows show it; nil when there is no such board. It opens at `place`, else where `window` left it,
  /// else where the board was left last. A new window lies beside `other`, by default the front one.
  @discardableResult
  func open(
    _ id: String, in window: BoardWindowController? = nil, at place: Place? = nil, beside other: BoardWindowController? = nil, display: Bool = true
  ) -> BoardWindowController? {
    guard let group = spaces.group(of: id) else { return nil }
    let open = documents.first { $0.boardID == id }, window = window ?? boardless
    let doc = open ?? BoardDocument(boardID: id, store: group.store, history: spaces.history(of: id))
    let old = windows.compactMap(\.window), from = (other ?? front)?.window
    let wc = window ?? BoardWindowController()
    if open == nil { NSDocumentController.shared.addDocument(doc) }
    if wc.boardID != id {
      if wc === boardless { boardless = nil }
      doc.take(wc, at: place ?? wc.left[id] ?? places[id])
      // a restored window has its own frame; scenarios keep their size
      if window == nil, display, DebugLaunch.control == nil, let from { wc.cascade(from: from, clearOf: old) }
      wire(wc.canvas, to: doc)
      // no other window gives it the keys
      if wc.window?.isKeyWindow == true { doc.front = wc }
      // what came while the app was closed may have moved all away from where the board opened; once its person has
      // touched it, nothing moves the view under them, as on the web
      Task { [weak doc, weak board = wc.board] in
        await group.engine.sync()
        // an edit made without a click or a key, as by VoiceOver, tells of itself as it reaches the store
        doc?.binding.flush()
        board?.synced()
      }
    }
    if open == nil { wire(doc) }
    liveChanged(group)
    if display {
      wc.showWindow(nil)
      shownLast = id
    }
    syncNow()
    return wc
  }

  /// This Mac as others see it: an id made once, and the macOS account's name until it is changed.
  static func me() -> Person {
    let d = UserDefaults.standard
    let device = d.string(forKey: "BreezyDevice").flatMap { Base64URL.decode($0)?.count == 16 ? $0 : nil } ?? newID()
    d.set(device, forKey: "BreezyDevice")
    return Person(device: device, name: d.string(forKey: "BreezyName") ?? NSFullUserName())
  }

  func setName(_ name: String) {
    UserDefaults.standard.set(name, forKey: "BreezyName")
    spaces.me = Person(device: spaces.me.device, name: name)
  }

  /// Hooks `canvas`, one of board `doc`'s, to its space's live layer, looked up each time, as the layer may come and go.
  private func wire(_ canvas: CanvasView, to doc: BoardDocument) {
    let id = doc.boardID
    canvas.onPointer = { [weak self, weak doc, weak canvas] p in
      // others see one pointer
      guard let canvas, doc?.front?.board?.canvas === canvas else { return }
      self?.spaces.group(of: id)?.live?.sendCursor(board: id, x: p.map { Double($0.x) }, y: p.map { Double($0.y) })
    }
    canvas.onSelection = { [weak self] in self?.updateLive() }
    canvas.presenceNow = { [weak self, weak doc] in
      guard let live = self?.spaces.group(of: id)?.live else { return nil }
      return (CanvasPresence(live, board: id, overlay: doc?.session?.overlay() ?? [:]), live.animating(on: id))
    }
    canvas.hold = { [weak doc] ids in doc?.session?.hold(ids) }
    canvas.onFloat = { [weak doc] in doc?.session?.edited() }
  }

  /// Hooks what board `doc`'s windows share to the space's live layer; what it asks is answered by the window written in
  /// or dragged in.
  private func wire(_ doc: BoardDocument) {
    let id = doc.boardID
    doc.binding.editing = { [weak doc] in doc?.writing?.editing?.id }
    doc.binding.blocked = { [weak self, weak doc] b, kept in
      weak var canvas = doc?.writing ?? doc?.front?.board?.canvas
      canvas?.cancelEditing(to: b)
      // the keys typed on went to no one, then to the sheet: once it is closed, the board has them again, as on the web
      self?.tell(Told.editEnded(kept: kept), on: canvas?.window) {
        if let canvas, let window = canvas.window, window.firstResponder === window { window.makeFirstResponder(canvas) }
      }
    }
    if let g = spaces.group(of: id) {
      doc.session = collab(g).open(
        id, model: doc.model, binding: doc.binding, caret: { [weak doc] in doc?.writing?.caret() },
        items: { [weak doc] start, now, ids, id in
          let items = Records.liveFields(from: start, to: now, ids: ids, board: id)
          guard let doc, let canvas = doc.canvases.first(where: { $0.core.view === doc.model.acting }) else { return items }
          return Records.floated(items, board: now, held: canvas.held.ids.intersection(ids), by: canvas.floating)
        })
      // what others finished meanwhile is in the board by now, no longer over it
      let ended = doc.binding.afterGesture
      doc.binding.afterGesture = { [weak self] in
        ended?()
        self?.liveChanged(g)
      }
    }
  }

  /// `g`'s Collab, made on first use.
  private func collab(_ g: Spaces.Group) -> Collab {
    if let c = collabs[ObjectIdentifier(g)] { return c }
    let c = Collab(group: g, holds: holds)
    collabs[ObjectIdentifier(g)] = c
    return c
  }

  /// Connects each space's live layer while one of its boards or a list of them shows, and says which board is in front
  /// and which show.
  func updateLive() {
    let visible = visibleWindows
    let listShown = visible.contains { ($0.windowController as? BoardWindowController)?.listShown == true }
    var shown: [String] = []
    for case let id? in visible.map({ ($0.windowController as? BoardWindowController)?.boardID }) where !shown.contains(id) { shown.append(id) }
    let front = (NSApp.keyWindow?.windowController as? BoardWindowController)?.board, key = front?.boardID
    for g in spaces.spaces {
      guard let live = g.live else { continue }
      if listShown || shown.contains(where: { g.store.title(of: $0) != nil }) { collab(g).show() } else { collab(g).hide() }
      let board = key.flatMap { g.store.title(of: $0) != nil ? $0 : nil }
      let others = shown.filter { $0 != board && g.store.title(of: $0) != nil }
      let selection = board == nil ? nil : front?.canvas.selection
      live.setPresence(board: board, boards: (board.map { [$0] } ?? []) + others, selection: selection.map { $0.sorted() } ?? [])
    }
  }

  /// Something changed in `g`'s live layer: its board windows and the lists follow.
  func liveChanged(_ g: Spaces.Group) {
    updateLive()
    for d in documents where g.store.title(of: d.boardID) != nil {
      d.binding.held()
      for canvas in d.canvases {
        // while the display link runs, it shows the presence each frame
        if !canvas.animatingPresence { canvas.presence = CanvasPresence(g.live, board: d.boardID, overlay: d.session?.overlay() ?? [:]) }
        if g.live?.animating(on: d.boardID) == true { canvas.animatePresence() }
      }
      for wc in d.boardWindows { wc.showPeople(g.live?.people(on: d.boardID) ?? []) }
    }
    // a changed card counts once they let go of it
    let held = Set(g.store.state.changed.keys).intersection(g.live?.taken ?? [])
    if held != changedHeld[ObjectIdentifier(g), default: []] {
      changedHeld[ObjectIdentifier(g)] = held
      newsChanged()
    }
    // the list follows only when who is on which board changes, not with every cursor
    let seen = spaces.spaces.flatMap { g in
      (g.live.map { Array($0.peers.values) } ?? []).compactMap { p in p.person.map { "\(p.board ?? "") \($0.device) \($0.name)" } }
    }.sorted().joined(separator: "\n")
    if seen != peopleSeen {
      peopleSeen = seen
      NotificationCenter.default.post(name: .peopleChanged, object: nil)
    }
  }

  /// Opens board `id` in one more window beside `window`, at the view `window` has of it.
  func openBeside(_ window: BoardWindowController?, _ id: String) {
    let from = window?.boardID == id ? window?.board : nil
    // by its corner, not its middle: the screen may leave the new window narrower
    if let made = open(id, beside: window), let from {
      made.board?.restore(origin: from.canvas.showing.origin, zoom: from.scrollView.magnification)
    }
  }

  /// Moves board `id` to `target`; its windows, if open, go on with the copy, each where it was.
  func move(_ id: String, to target: Spaces.Group) {
    let doc = documents.first { $0.boardID == id }, front = doc?.front
    for c in doc?.canvases ?? [] { c.endEditing() }
    doc?.binding.flush()
    front?.board?.keepPlace()
    let place = places[id], shown = [front].compactMap { $0 } + (doc?.boardWindows ?? []).filter { $0 !== front }
    // the original's end leaves its window be
    closing.insert(id)
    defer { closing.remove(id) }
    guard let new = spaces.move(id, to: target) else { return }
    for wc in windows { wc.left[new] = wc.left[id] }
    // the front one first, which goes on as the front one
    for wc in shown { open(new, in: wc, at: wc.board?.kept, display: false) }
    places[new] = place
  }

  /// Closes `group`'s boards and forgets its space on this Mac.
  func leave(_ group: Spaces.Group) {
    for d in documents where group.store.title(of: d.boardID) != nil { end(d) }
    spaces.leave(group)
    collabs[ObjectIdentifier(group)] = nil
    newsChanged()
    NotificationCenter.default.post(name: .boardsChanged, object: nil)
  }
}
