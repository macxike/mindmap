// Color themes. Each map picks one; the app's panels follow its light/dark-ness.

import type { ThemeName } from './model';

export interface Theme {
  name: ThemeName;
  label: string;
  dark: boolean;
  background: string;
  palette: string[]; // branch colors, in order
  nodeFill: string;
  text: string;
  rootFill: string;
  rootText: string;
  muted: string; // done tasks, icons
  connection: string;
  highlight: string; // search match
  highlightCurrent: string;
}

export const THEMES: Record<ThemeName, Theme> = {
  classic: {
    name: 'classic', label: 'Classic', dark: false,
    background: '#f7f7f5',
    palette: ['#4a7cff', '#f0883e', '#2fb67a', '#d94f8a', '#8b5cf6', '#e0b400', '#13a8c2', '#e5534b'],
    nodeFill: '#ffffff', text: '#1d1d1f', rootFill: '#1d1d1f', rootText: '#ffffff',
    muted: '#8e8e93', connection: '#8e8e93', highlight: '#fff3c2', highlightCurrent: '#ffd54a',
  },
  dark: {
    name: 'dark', label: 'Dark', dark: true,
    background: '#1c1c1e',
    palette: ['#6e9bff', '#ff9f5a', '#45d39a', '#ff6fa8', '#a57cff', '#ffd23f', '#3fd0e6', '#ff6b63'],
    nodeFill: '#2c2c2e', text: '#f2f2f7', rootFill: '#f2f2f7', rootText: '#1c1c1e',
    muted: '#8e8e93', connection: '#98989d', highlight: '#5c4d12', highlightCurrent: '#8a6d00',
  },
  pastel: {
    name: 'pastel', label: 'Pastel', dark: false,
    background: '#fbf8f3',
    palette: ['#7fa6ff', '#ffa877', '#7fd3a9', '#f294bd', '#b79bff', '#ecc35f', '#7fcfdf', '#f2877f'],
    nodeFill: '#ffffff', text: '#3a3a3c', rootFill: '#3a3a3c', rootText: '#ffffff',
    muted: '#a1a1a6', connection: '#b0b0b5', highlight: '#fff3c2', highlightCurrent: '#ffd54a',
  },
  mono: {
    name: 'mono', label: 'Mono', dark: false,
    background: '#ffffff',
    palette: ['#1d1d1f', '#48484a', '#636366', '#3a3a3c'],
    nodeFill: '#ffffff', text: '#1d1d1f', rootFill: '#1d1d1f', rootText: '#ffffff',
    muted: '#8e8e93', connection: '#aeaeb2', highlight: '#ececec', highlightCurrent: '#d1d1d6',
  },
};

export function themeFor(name: ThemeName | undefined): Theme {
  return THEMES[name ?? 'classic'] ?? THEMES.classic;
}
