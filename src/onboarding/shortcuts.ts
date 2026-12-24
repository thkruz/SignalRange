/**
 * @file shortcuts - Every keyboard shortcut of the game, for the overlay in the game menu
 */

export const SHORTCUTS: readonly { group: string; keys: readonly (readonly [keys: string, does: string])[] }[] = [
  {
    group: 'Everywhere',
    keys: [
      ['Esc', 'Close, go back, or open the game menu'],
      ['?', 'Show this list'],
      ['Tab, Shift+Tab', 'Go to the next or the previous control'],
      ['Enter, Space', 'Use the control'],
      ['O', 'Show the current objective'],
    ],
  },
  {
    group: 'Station rooms',
    keys: [
      ['Arrow keys, W A S D', 'Walk that way'],
      ['B', 'Mission brief'],
      ['C', 'Checklist'],
      ['M', 'Messages'],
      ['F', 'Open or fold a question'],
      ['Esc', 'Free the mouse, or step back'],
      ['Hold Tab', 'Show everything you can use'],
    ],
  },
  {
    group: 'Field missions',
    keys: [
      ['C', 'Clipboard'],
      ['N', 'Notebook'],
      ['R', 'Radio'],
      ['Tab', 'Go to the next thing'],
      ['Hold Tab', 'Show everything you can use'],
    ],
  },
  {
    group: 'Radio bench',
    keys: [
      ['Arrow keys', 'Move between connectors, or move the selected part'],
      ['Shift+Arrow keys', 'Move a part in larger steps'],
      ['A', 'Open the parts shelf'],
      ['U', 'Unplug the selected part'],
      ['Delete, Backspace', 'Put the selected part or cable away'],
      ['Ctrl+Z', 'Undo'],
      ['Page Up, Page Down, Home, End', 'Change a cable length in large steps'],
    ],
  },
];
