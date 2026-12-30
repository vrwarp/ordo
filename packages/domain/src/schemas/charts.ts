/** Charts (chart.ts has their shape). */
import type { z } from 'zod';
import { chartSchemas } from '../chart.ts';
import { Gradient, LineDash, Rgba, length } from './primitives.ts';
import { TextPara, TextRun } from './text.ts';

/* A chart drawn by ordo (design/27 M9, `ShapeObject.chart`, origin.role 'chart'): `chart.ts`. */
const charts = chartSchemas({ Rgba, length, Gradient, LineDash, TextRun, TextPara });
export const ChartFill = charts.ChartFill;
export type ChartFill = z.infer<typeof ChartFill>;
export const ChartLine = charts.ChartLine;
export type ChartLine = z.infer<typeof ChartLine>;
export const ChartText = charts.ChartText;
export type ChartText = z.infer<typeof ChartText>;
export const ChartBox = charts.ChartBox;
export type ChartBox = z.infer<typeof ChartBox>;
export const ChartLabels = charts.ChartLabels;
export type ChartLabels = z.infer<typeof ChartLabels>;
export const ChartMarker = charts.ChartMarker;
export type ChartMarker = z.infer<typeof ChartMarker>;
export const ChartPoint = charts.ChartPoint;
export type ChartPoint = z.infer<typeof ChartPoint>;
export const ChartSeries = charts.ChartSeries;
export type ChartSeries = z.infer<typeof ChartSeries>;
export const ChartGroup = charts.ChartGroup;
export type ChartGroup = z.infer<typeof ChartGroup>;
export const ChartTitle = charts.ChartTitle;
export type ChartTitle = z.infer<typeof ChartTitle>;
export const ChartAxis = charts.ChartAxis;
export type ChartAxis = z.infer<typeof ChartAxis>;
export const ChartData = charts.ChartData;
export type ChartData = z.infer<typeof ChartData>;
