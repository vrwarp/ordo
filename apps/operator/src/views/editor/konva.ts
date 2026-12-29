/*
 * The parts of Konva that the slide canvas draws with, and no others: `react-konva` by itself brings every shape and
 * every filter (70 kB that the booth computer loads and never uses). A part that is not imported here is not known to
 * the canvas, so a new one is added to both lists.
 */
import 'konva/lib/shapes/Line.js';
import 'konva/lib/shapes/Rect.js';
import 'konva/lib/shapes/Transformer.js';

export { Group, Layer, Line, Rect, Shape, Stage, Transformer } from 'react-konva/lib/ReactKonvaCore.js';
