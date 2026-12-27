import AppKit
import BreezyKit

/// One board's windows, while they show it, and undo, without a file: the board lives in the library's store. The windows
/// share the model, its binding and session, as one person does one thing at a time on a board (`BoardModel.act`); each has
/// a canvas of its own, with its place, selection and Find.
/// AppKit's documents still give the window its undo manager and title.
final class BoardDocument: NSDocument {
  let boardID: String
  let model: BoardModel
  let binding: BoardBinding
  /// Its space's Collab session, while open.
  var session: Collab.Session?

  init(boardID: String, store: Store, history: BoardHistory) {
    self.boardID = boardID
    // stacked as this Mac measures text; the store keeps the positions as they came
    var b = store.board(boardID)
    let heights = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(TextMetrics.frontHeight($0.text, width: CGFloat($0.w)))) })
    b.gravity { heights[$0] ?? 2 * Metrics.grid }
    model = BoardModel(board: b, history: history)
    binding = BoardBinding(id: boardID, model: model, store: store)
    super.init()
    undoManager = model.undoManager
  }

  var boardWindows: [BoardWindowController] { windowControllers.compactMap { $0 as? BoardWindowController } }
  var canvases: [CanvasView] { boardWindows.compactMap { $0.board?.canvas } }

  /// The window that had the keys last: the one others see the pointer in.
  var front: BoardWindowController? {
    get { boardWindows.first { $0 === last } ?? boardWindows.first }
    set {
      let old = front
      last = newValue
      if old !== front, let c = front?.board?.canvas { c.onPointer?(c.core.pointer.map { NSPoint(x: $0.x, y: $0.y) }) }
    }
  }
  private weak var last: BoardWindowController?
  var windowController: BoardWindowController? { front }

  /// Where a card is being written.
  var writing: CanvasView? { canvases.first { $0.editing != nil } }

  /// Shows this board at `place` in `wc`, whose own board, if any, closes without its window.
  func take(_ wc: BoardWindowController, at place: Place?) {
    if let old = wc.document as? BoardDocument {
      old.removeWindowController(wc)
      if old.windowControllers.isEmpty { old.close() }
    }
    wc.show(BoardViewController(model: model, boardID: boardID, at: place))
    addWindowController(wc)
    // AppKit has just made these its document controller's
    wc.window?.identifier = NSUserInterfaceItemIdentifier("board")
    wc.window?.restorationClass = BoardRestorer.self
    stack(as: wc.canvas)
    retitle()
  }

  /// All canvases measure alike; one that goes measures on until another takes over.
  private func stack(as canvas: CanvasView) { binding.restack = { [weak canvas] b in canvas?.restack(&b) } }

  override var displayName: String! {
    get { title() }
    set {}
  }

  /// The board's title, with the number of its window from the second on.
  private func title(_ number: Int = 1) -> String {
    MainActor.assumeIsolated {
      guard let g = Library.shared.spaces.group(of: boardID), let title = g.store.title(of: boardID) else { return "Board" }
      let name = number > 1 ? "\(title):\(number)" : title
      return g.space == nil ? name : "\(name) — \(g.name)"
    }
  }

  func title(of wc: BoardWindowController) -> String { title((boardWindows.firstIndex { $0 === wc } ?? 0) + 1) }

  /// The windows after one that came or went have another number.
  private func retitle() { for wc in boardWindows { wc.synchronizeWindowTitleWithDocumentName() } }

  // the store saves; a document never counts as edited, so closing never asks
  override func updateChangeCount(_ change: NSDocument.ChangeType) {}
  override var isDocumentEdited: Bool { false }

  /// A window leaves the document before `close()`, so its edit ends and its place is kept here.
  override func removeWindowController(_ windowController: NSWindowController) {
    if let wc = windowController as? BoardWindowController, let place = wc.board?.leave() { wc.left[boardID] = place }
    super.removeWindowController(windowController)
    if let c = canvases.first { stack(as: c) }
    retitle()
  }

  override func close() {
    for c in canvases { c.endEditing() }
    binding.flush()
    session?.close()
    super.close()
  }
}

/// Brings back the windows open at quit, whose state holds their board's id, several on one board too. One without a board
/// doesn't come back, nor does the Boards window that builds before the sidebar had: `applicationDidFinishLaunching` sees
/// to a window.
final class BoardRestorer: NSObject, NSWindowRestoration {
  static func restoreWindow(
    withIdentifier identifier: NSUserInterfaceItemIdentifier, state: NSCoder, completionHandler: @escaping (NSWindow?, Error?) -> Void
  ) {
    let window = MainActor.assumeIsolated {
      (state.decodeObject(of: NSString.self, forKey: "board") as String?).flatMap { Library.shared.open($0, display: false)?.window }
    }
    completionHandler(window, window == nil ? CocoaError(.fileNoSuchFile) : nil)
  }
}
