import AppKit
import BreezyKit

/// Keeps its client as long as itself, as NSTextFinder doesn't: AppKit's shared finder still asks for it while a closed
/// window's views go, after the window's controller (#657).
final class BoardFinder: NSTextFinder {
  var boardClient: BoardFinderClient? { didSet { client = boardClient } }
}

/// Lets the system find bar search the board: the text comes from BreezyKit's SearchIndex, and
/// found ranges map back to cards and lanes on the canvas.
final class BoardFinderClient: NSObject, NSTextFinderClient {
  private unowned let canvas: CanvasView
  private var cached: SearchIndex?
  private var selection = NSRange(location: 0, length: 0)

  private var shown: NSRange?

  /// The card or lane of the match last shown, while it is still one of `matches`.
  func shownID(among matches: [NSValue]) -> String? {
    guard let shown, matches.contains(where: { $0.rangeValue == shown }) else { return nil }
    return index.locate(shown)?.entry.id
  }

  init(canvas: CanvasView) {
    self.canvas = canvas
  }

  private var index: SearchIndex {
    if let cached { return cached }
    let i = SearchIndex(canvas.board)
    cached = i
    return i
  }

  func invalidate() { cached = nil }

  var string: String { index.string }
  var isSelectable: Bool { true }
  var allowsMultipleSelection: Bool { false }
  var isEditable: Bool { false }
  var firstSelectedRange: NSRange { selection }

  var selectedRanges: [NSValue] {
    get { [NSValue(range: selection)] }
    set { selection = newValue.first?.rangeValue ?? NSRange(location: 0, length: 0) }
  }

  func scrollRangeToVisible(_ range: NSRange) {
    guard let hit = index.locate(range) else { return }
    shown = range
    canvas.reveal(hit.entry, hit.local)
  }

  var visibleCharacterRanges: [NSValue] {
    index.entries.filter { canvas.isVisible($0.id) }.map { NSValue(range: $0.range) }
  }

  func rects(forCharacterRange range: NSRange) -> [NSValue]? {
    guard let hit = index.locate(range) else { return nil }
    return canvas.textRects(hit.entry, hit.local).map { NSValue(rect: $0) }
  }

  func contentView(at index: Int, effectiveCharacterRange outRange: NSRangePointer) -> NSView {
    let entry = self.index.entries.first { NSLocationInRange(index, $0.range) || index == NSMaxRange($0.range) }
    outRange.pointee = entry?.range ?? NSRange(location: index, length: 0)
    return canvas
  }

  func drawCharacters(in range: NSRange, forContentView view: NSView) {
    guard let hit = index.locate(range) else { return }
    canvas.drawText(hit.entry, hit.local)
  }
}
