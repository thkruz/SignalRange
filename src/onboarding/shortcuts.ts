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
      ['F', 'Answer a question'],
      ['N', 'Notebook'],
      ['R', 'Radio'],
      ['Tab, Shift+Tab', 'Go to the next or the previous thing'],
      ['Hold Tab', 'Show everything you can use'],
      ['Esc', 'Free the mouse, or close the documents or the log'],
      ['Arrow keys', 'Turn a connector you look at closely'],
    ],
  },
  {
    group: 'Camera monitors',
    keys: [
      ['1 to 9', 'Show that camera'],
      ['C', 'Close-up views'],
      ['I', 'Look inside'],
      ['Left, Right Arrow', 'Walk, or go to the next tour view'],
    ],
  },
  {
    group: 'Laptop and radio controls',
    keys: [
      ['Arrow keys', 'Turn a knob, tune, or move in a list'],
      ['Left, Right Arrow on the spectrum', 'Tune'],
      ['Shift+Left, Shift+Right', 'Tune in larger steps'],
      ['Up, Down Arrow on the spectrum', 'Change the filter width'],
      ['Page Up, Page Down', 'Move the spectrum view, or turn a knob faster'],
      ['Home', 'Center the spectrum on the tuned signal'],
      ['Home, End', 'Go to the first or the last item or value'],
      ['Enter', 'Accept a typed value'],
    ],
  },
  {
    group: 'Part menus',
    keys: [
      ['Shift+F10, Menu key', 'Open the menu for a part'],
      ['Arrow keys, Home, End', 'Move in the menu'],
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
