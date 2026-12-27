import AppKit
import BreezyKit

extension CanvasView {
  private func rect(of id: String) -> Rect? {
    if let c = board.card(id) { return drawnRect(c) }
    return board.lane(id)?.rect
  }

  /// Scrolls the item of `e` into view, or as much of it as fits around its text's `local`; a match on a card's back
  /// turns the card over.
  func reveal(_ e: SearchIndex.Entry, _ local: NSRange) {
    let id = e.id, back = e.side == .back
    if board.card(id) != nil { core.turnForFind(id, back: back) }
    guard let r = rect(of: id) else { return }
    let whole = Rect(x: r.x - 48, y: r.y - 48, w: r.w + 96, h: r.h + 96)
    let hit = textRects(e, local).reduce(NSRect.null) { $0.union($1) }
    let part = hit.isNull ? r : Rect(x: hit.minX, y: hit.minY, w: hit.width, h: hit.height)
    // the find bar and the scrollers cover the insets
    let v = visibleRect, i = enclosingScrollView?.contentView.contentInsets ?? NSEdgeInsets()
    let piece = whole.fitted(v.width - i.left - i.right, v.height - i.top - i.bottom, around: part)
    scrollToVisible(doc(piece))
    // else the turn's pan goes on to the back's top
    if back, piece != whole { (enclosingScrollView as? BoardScrollView)?.springScroll(to: visibleRect.origin) }
  }

  /// Find closed: the card it turned turns back, its front in sight if its back was.
  func endFind() {
    let seen = visibleRect
    guard let id = core.endFind(), let c = board.card(id) else { return }
    let r = frontRect(c), back = Rect(x: c.x, y: c.y, w: Metrics.backWidth, h: Double(TextMetrics.backHeight(c)))
    guard doc(back).intersects(seen) else { return }
    follow("find") { area, z in Rect(x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z).revealShift(in: area) }
  }

  func isVisible(_ id: String) -> Bool { rect(of: id).map { doc($0).intersects(visibleRect) } ?? false }

  /// An entry's text laid out as drawn, and the canvas point where its first line starts.
  func textLayout(_ e: SearchIndex.Entry) -> (NSAttributedString, CGFloat, NSPoint)? {
    switch e.side {
    case .front:
      guard let c = board.card(e.id) else { return nil }
      let r = doc(drawnRect(c))
      return (Typo.front(c.text), r.width - 2 * Typo.padX, NSPoint(x: r.minX + Typo.padX, y: r.minY + Typo.padY))
    case .back:
      guard let c = board.card(e.id) else { return nil }
      let r = doc(drawnRect(c))
      return (NSAttributedString(string: c.notes ?? "", attributes: Typo.notesAttrs), r.width - 2 * Typo.backPad,
              NSPoint(x: r.minX + Typo.backPad, y: r.minY + Typo.backPad + TextMetrics.headingHeight(c)))
    case .title:
      guard let l = board.lane(e.id) else { return nil }
      let r = doc(l.rect)
      let t = LaneView.headerTextRect(width: r.width)
      return (Typo.laneTitle(l.title), t.width,
              NSPoint(x: r.minX + t.minX, y: r.minY + t.minY))
    }
  }

  /// `local`, a range of an entry's text, in the text as drawn: a lane's title is in capitals.
  private func drawn(_ e: SearchIndex.Entry, _ local: NSRange) -> NSRange {
    guard e.side == .title, let l = board.lane(e.id) else { return local }
    return l.title.uppercasedRange(local)
  }

  func textRects(_ e: SearchIndex.Entry, _ local: NSRange) -> [NSRect] {
    guard let (s, width, origin) = textLayout(e) else { return [] }
    let local = drawn(e, local)
    let (storage, manager, container) = TextMetrics.layout(s, width: width)
    let glyphs = manager.glyphRange(forCharacterRange: local, actualCharacterRange: nil)
    var rects: [NSRect] = []
    manager.enumerateEnclosingRects(forGlyphRange: glyphs, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0), in: container) { r, _ in
      rects.append(r.offsetBy(dx: origin.x, dy: origin.y))
    }
    withExtendedLifetime(storage) {}
    return rects
  }

  func drawText(_ e: SearchIndex.Entry, _ local: NSRange) {
    guard let (s, width, origin) = textLayout(e) else { return }
    let (storage, manager, _) = TextMetrics.layout(s, width: width)
    let local = drawn(e, local)
    manager.drawGlyphs(forGlyphRange: manager.glyphRange(forCharacterRange: local, actualCharacterRange: nil), at: origin)
    withExtendedLifetime(storage) {}
  }
}
