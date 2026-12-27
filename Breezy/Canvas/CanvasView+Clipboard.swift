import AppKit
import BreezyKit

/// ⌘C, ⌘X and ⌘V on the board, through the system pasteboard: the cards as plain text and as the web app's HTML; text
/// or a link from another app pastes as one card.
extension CanvasView: NSMenuItemValidation {
  var boardID: String? { (window?.windowController as? BoardWindowController)?.boardID }

  func write(_ clip: Clip?) {
    guard let clip else { return }
    let pb = NSPasteboard.general
    pb.clearContents()
    pb.setString(clip.html, forType: .html)
    pb.setString(clip.text, forType: .string)
  }

  /// What a paste would put on the board; a link some apps copy as a URL alone.
  var pasted: Pasted? {
    let pb = NSPasteboard.general
    return Pasted(html: pb.string(forType: .html), text: pb.string(forType: .string) ?? pb.string(forType: .URL))
  }

  @objc func copy(_ sender: Any?) { boardID.map { write(core.copySelection(board: $0)) } }

  @objc func cut(_ sender: Any?) { boardID.map { write(core.cutSelection(board: $0)) } }

  @objc func paste(_ sender: Any?) { paste(near: visibleWorldCentre) }

  /// The copies near `c`, scrolled into sight.
  func paste(near c: NSPoint) {
    guard let id = boardID else { return }
    guard let pasted else { return core.flight.note(.decision, "paste source", ["from": .string("none")]) }
    let had = Set(board.cards.map(\.id)), centre = Point(x: Double(c.x), y: Double(c.y))
    switch pasted {
    case .cards(let clip): core.paste(clip, board: id, centre: centre)
    case .text(let text): core.paste(text: text, board: id, centre: centre)
    }
    let r = board.cards.filter { !had.contains($0.id) }.reduce(NSRect.null) { $0.union(doc(drawnRect($1))) }
    if !r.isNull { scrollToVisible(r.insetBy(dx: -48, dy: -48)) }
  }

  var canPaste: Bool { boardID != nil && (!model.inGesture || model.elsewhere(core.view)) && pasted != nil }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    switch item.action {
    case #selector(delete(_:)): drag == nil && !selection.isEmpty
    case #selector(copy(_:)), #selector(cut(_:)): selection.contains { board.card($0) != nil }
    case #selector(paste(_:)): canPaste
    default: true
    }
  }
}
