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
    spaces.flushLocal = { [weak self] in self?.documents.forEach { $0.binding.flush() } }
    spaces.onLive = { [weak self] g in self?.liveChanged(g) }
    spaces.onRefused = { [weak self] g, ids in
      for d in self?.documents ?? [] where g.store.title(of: d.boardID) != nil { d.windowController?.canvas.refused(ids) }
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

  var documents: [BoardDocument] { NSDocumentController.shared.documents.compactMap { $0 as? BoardDocument } }

  /// Each space's status, prefixed by its name, for the Breezy menu.
  var statusLines: [String] {
    spaces.groups.filter { $0.space != nil }.flatMap { g in (g.engine.status.lines() + [g.live?.directStatus].compactMap { $0 }).map { "\(g.name) — \($0)" } }
  }

  /// The group of the key board window, else of the Boards window's selection, else On this device.
  var currentGroup: Spaces.Group {
    if let d = NSApp.keyWindow?.windowController?.document as? BoardDocument, let g = spaces.group(of: d.boardID) { return g }
    return BoardsWindowController.shared.selectedGroup ?? spaces.local
  }

  func syncNow() { spaces.syncAll() }

  /// Every 5 s while a board or the Boards window shows.
  private func poll() {
    if visibleWindows.contains(where: { $0.windowController is BoardWindowController || $0.windowController is BoardsWindowController }) {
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
      d.windowController?.canvas.endEditing()
      d.windowController?.board.keepPlace()
      d.binding.flush()
    }
    // a board's name being typed in the Boards window
    for w in NSApp.windows where w.windowController is BoardsWindowController { w.makeFirstResponder(nil) }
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
          d.close()
          closing.remove(d.boardID)
          // deleted on another device: the list, as on the web, rather than no window
          if remote && documents.isEmpty { BoardsWindowController.shared.showWindow(nil) }
          continue
        }
        if remote {
          d.windowController?.canvas.staying { d.binding.pull() } ?? d.binding.pull()
          d.windowController?.board.arrived()
        } else {
          d.windowController?.board.touched = true
        }
      }
      d.windowController?.synchronizeWindowTitleWithDocumentName()
    }
    // after the windows, as the edit a closing one ends writes what was typed last
    if !boards.filter({ group.store.rescue($0) != nil }).isEmpty {
      BoardsWindowController.shared.showWindow(nil)
      tell(Told.boardDeleted, on: BoardsWindowController.shared.window)
    }
    NotificationCenter.default.post(name: .boardsChanged, object: nil)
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

  /// Board `id`'s window: the one that shows it, else `window`, which leaves its board for this one, else a new one; nil
  /// when there is no such board. A board has one window at most, so one shown elsewhere comes forward there.
  @discardableResult
  func open(_ id: String, in window: BoardWindowController? = nil, display: Bool = true) -> BoardWindowController? {
    let doc: BoardDocument
    if let open = documents.first(where: { $0.boardID == id }) {
      doc = open
    } else {
      guard let group = spaces.group(of: id) else { return nil }
      doc = BoardDocument(boardID: id, store: group.store)
      NSDocumentController.shared.addDocument(doc)
      if let window { doc.take(window) } else { doc.makeWindowControllers() }
      wire(doc)
      // what came while the app was closed may have moved all away from where the board opened; once its person has
      // touched it, nothing moves the view under them, as on the web
      if let was = places[id] {
        Task { [weak doc] in
          await group.engine.sync()
          // an edit made without a click or a key, as by VoiceOver, tells of itself as it reaches the store
          doc?.binding.flush()
          if let board = doc?.windowController?.board, !board.touched, places[id] == was, board.shown(was) == nil { board.fit() }
        }
      }
    }
    if let g = spaces.group(of: id) { liveChanged(g) }
    if display { doc.showWindows() }
    syncNow()
    return doc.windowController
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

  /// Hooks board `doc`'s window to its space's live layer, looked up each time, as the layer may come and go.
  private func wire(_ doc: BoardDocument) {
    let id = doc.boardID
    guard let canvas = doc.windowController?.canvas else { return }
    canvas.onPointer = { [weak self] p in
      self?.spaces.group(of: id)?.live?.sendCursor(board: id, x: p.map { Double($0.x) }, y: p.map { Double($0.y) })
    }
    canvas.onSelection = { [weak self] in self?.updateLive() }
    canvas.presenceNow = { [weak self, weak doc] in
      guard let live = self?.spaces.group(of: id)?.live else { return nil }
      return (CanvasPresence(live, board: id, overlay: doc?.session?.overlay() ?? [:]), live.animating(on: id))
    }
    canvas.hold = { [weak doc] ids in doc?.session?.hold(ids) }
    doc.binding.editing = { [weak canvas] in canvas?.editing?.id }
    doc.binding.blocked = { [weak self, weak canvas] b, kept in
      canvas?.cancelEditing(to: b)
      // the keys typed on went to no one, then to the sheet: once it is closed, the board has them again, as on the web
      self?.tell(Told.editEnded(kept: kept), on: canvas?.window) {
        if let canvas, let window = canvas.window, window.firstResponder === window { window.makeFirstResponder(canvas) }
      }
    }
    canvas.onFloat = { [weak doc] in doc?.session?.edited() }
    if let g = spaces.group(of: id) {
      doc.session = collab(g).open(
        id, model: doc.model, binding: doc.binding, caret: { [weak doc] in doc?.windowController?.canvas.caret() },
        items: { [weak canvas] start, now, ids, id in
          let items = Records.liveFields(from: start, to: now, ids: ids, board: id)
          guard let canvas else { return items }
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

  /// Connects each space's live layer while one of its boards or the Boards window shows, and says which board is in front
  /// and which show.
  func updateLive() {
    let visible = visibleWindows
    let listShown = visible.contains { $0.windowController is BoardsWindowController }
    let shown = visible.compactMap { ($0.windowController?.document as? BoardDocument)?.boardID }
    let key = (NSApp.keyWindow?.windowController?.document as? BoardDocument)?.boardID
    for g in spaces.spaces {
      guard let live = g.live else { continue }
      if listShown || shown.contains(where: { g.store.title(of: $0) != nil }) { collab(g).show() } else { collab(g).hide() }
      let board = key.flatMap { g.store.title(of: $0) != nil ? $0 : nil }
      let others = shown.filter { $0 != board && g.store.title(of: $0) != nil }
      let selection = board.flatMap { b in documents.first { $0.boardID == b }?.windowController?.canvas.selection }
      live.setPresence(board: board, boards: (board.map { [$0] } ?? []) + others, selection: selection.map { $0.sorted() } ?? [])
    }
  }

  /// Something changed in `g`'s live layer: its board windows and the Boards window follow.
  func liveChanged(_ g: Spaces.Group) {
    updateLive()
    for d in documents where g.store.title(of: d.boardID) != nil {
      d.binding.held()
      guard let canvas = d.windowController?.canvas else { continue }
      // while the display link runs, it shows the presence each frame
      if !canvas.animatingPresence { canvas.presence = CanvasPresence(g.live, board: d.boardID, overlay: d.session?.overlay() ?? [:]) }
      if g.live?.animating(on: d.boardID) == true { canvas.animatePresence() }
      d.windowController?.showPeople(g.live?.people(on: d.boardID) ?? [])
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

  /// Moves board `id` to `target`; its window, if open, closes with the original and opens on the copy.
  func move(_ id: String, to target: Spaces.Group) {
    let doc = documents.first { $0.boardID == id }
    doc?.windowController?.canvas.endEditing()
    doc?.binding.flush()
    guard let new = spaces.move(id, to: target) else { return }
    if doc != nil { open(new) }
  }

  /// Closes `group`'s boards and forgets its space on this Mac.
  func leave(_ group: Spaces.Group) {
    for d in documents where group.store.title(of: d.boardID) != nil { d.close() }
    spaces.leave(group)
    collabs[ObjectIdentifier(group)] = nil
    if documents.isEmpty { BoardsWindowController.shared.showWindow(nil) }
    NotificationCenter.default.post(name: .boardsChanged, object: nil)
  }
}
