# ADR 0043: A shape and its words are one thing in the editor, and a QR code is a drawn shape

Status: accepted, built 2027-01-01. Date: 2027-01-01. The rules are in [design/15](../design/15-operator-app.md) ("Words in a shape", "QR codes"),
the stored fields in [design/11](../design/11-domain-model.md).

## Context

People who come from PowerPoint or Google Slides double-click a shape and type. In ordo nothing happened. A PowerPoint import already stored a shape with
text as two objects, a shape and a text box in one group (`origin.group`, [design/27](../design/27-pptx-native-renderer.md) §6), and the editor treated the
two as any group: a second click took one of them alone, and a resize kept the proportions and made the letters larger.

A QR code for a slide had to be made on another site, as a picture with that site's link in it. ordo has an encoder of its own
(`packages/client/src/qr.ts`).

## Decision

1. **Words in a shape are a text box grouped with it**, as the import stores them: no new field, and every build draws them.
2. **A text is the shape's when it lies in the shape's text area**, or when PowerPoint had the two as one shape and it still lies in it. Being two in a
   group is not enough: a label in a card's corner and a caption under it are things of their own. On 60 public decks the rule finds all 111 pairs that can
   be edited.
3. **The pair is one thing**: double-click and Enter type in it, a resize wraps the words again at their size, and its text box goes with the last word.
   This changes what imported pairs did, which was to scale their letters. Any other group keeps its rules. In a larger group the pair is one member.
4. **A QR code is one shape drawn by `decor`**: a white square and the dark modules as one outline, with the text it opens in `ShapeObject.qr`. Not
   `geom`, which has one fill and so cannot draw both, and not a picture, which would not know its link.
5. **Nothing that would stop it scanning is offered**: no fill, outline, opacity, flip, effect or other shape, and it stays square.

## Consequences

- No change of the output renderer, so no stored slide picture is made again.
- A build without the `qr` field draws the code but cannot change its link, and may stretch it.
- Words moved out of their place in a shape (by Alt-click) are no longer the shape's, unless PowerPoint made them.
