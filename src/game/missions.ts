import { LANDMARKS } from '../world/city';

export interface DialogueLine {
  speaker: string;
  text: string;
}

export type StepType = 'enter' | 'interact' | 'hold' | 'wantedZeroEnter' | 'driveEnter';

export interface MissionStep {
  type: StepType;
  text: string;
  hint?: string; // shown while another character is active
  char?: number; // required active character for this objective
  marker?: { x: number; z: number };
  label?: string;
  radius?: number;
  holdTime?: number;
  onStart?: DialogueLine[];
  onDone?: DialogueLine[];
  reward?: number;
  alarm?: number;
}

export interface MissionDef {
  id: string;
  title: string;
  lead: number; // character index the mission belongs to
  startChar: number;
  startMarker: { x: number; z: number };
  startLabel: string;
  startRadius: number;
  startDialogue: DialogueLine[];
  steps: MissionStep[];
  reward: number;
}

export const INTRO_SLIDES: Array<{ kicker: string; title: string; lines: string[] }> = [
  {
    kicker: 'SURYAPUR · 2026',
    title: 'A city of twenty million dreams',
    lines: [
      'A coastal metropolis where skyscrapers rise faster than the tide. Old neighbourhoods sit in the shadow of glass towers.',
      'Everyone here is hustling. Most people are just trying to get home.',
    ],
  },
  {
    kicker: 'THE MAN',
    title: 'Rajveer Seth builds the future',
    lines: [
      'Seth Constructions turns slums into luxury towers and calls it progress.',
      'His money moves through a web of shell companies. Nobody official asks where it comes from.',
    ],
  },
  {
    kicker: 'THE THREE',
    title: 'Three people who will ask',
    lines: [
      'VICKY — a street hustler from Dhobi Lane who collects hafta and drives like he owns the road.',
      'MEERA — an ex-police inspector dismissed for asking the wrong questions. Her brother Ishaan kept asking until someone killed him.',
      'DEV — a Kalpana Infotech analyst who found the shell accounts and got suspended for it.',
    ],
  },
  {
    kicker: 'ONE CHANCE',
    title: 'Take the city back',
    lines: [
      'Switch between Vicky, Meera and Dev at any time. Each has their own money, health and place in the city.',
      'Follow the gold markers, build the case, and hit Seth Docks before the final payment clears.',
      'WASD to move or drive. Press SHIFT to lock the mouse and look around; with the cursor free, hold right mouse and drag to look. CTRL sprints. E to interact or enter a vehicle. LMB fire, R reload, Q swap weapon, F punch. TAB or 1–3 to switch. ESC to pause.',
      'On a phone or tablet, use the on-screen stick and buttons. Drag the view to look around.',
    ],
  },
];

export const ENDING_LINES: string[] = [
  'Rajveer Seth is arrested at his penthouse before sunrise. The CBI carries twelve boxes of files out of Seth Docks.',
  'Vicky’s mother gets her shop back. He still parks the van badly.',
  'Meera is reinstated with a commendation she refuses to frame. Ishaan’s name is read into the court record.',
  'Dev is offered his old job at Kalpana. He takes a post with the Central Bureau instead.',
  'Suryapur keeps moving. The city is yours to roam.',
];

export const MISSIONS: MissionDef[] = [
  // -------------------------------------------------------------------------
  {
    id: 'hafta',
    title: 'Chai, Cash and a Crate',
    lead: 0,
    startChar: 0,
    startMarker: LANDMARKS.kakaGarage,
    startLabel: 'TALK TO KAKA',
    startRadius: 3.2,
    startDialogue: [
      { speaker: 'KAKA', text: 'Vicky! Three shops still owe this week’s hafta. Sharma Chai, Gupta Paan, Rafiq Auto.' },
      { speaker: 'VICKY', text: 'And my cut?' },
      { speaker: 'KAKA', text: 'Your cut is my blessing. Bring it all back here.' },
    ],
    steps: [
      {
        type: 'interact',
        char: 0,
        marker: LANDMARKS.shopChai,
        radius: 3.2,
        label: 'COLLECT HAFTA',
        text: 'Collect the hafta from Sharma Chai Stall',
        onDone: [
          { speaker: 'SHARMA', text: 'Every week you people come... take it.' },
          { speaker: 'VICKY', text: 'Pleasure doing business, uncle.' },
        ],
        reward: 1500,
      },
      {
        type: 'interact',
        char: 0,
        marker: LANDMARKS.shopPaan,
        radius: 3.2,
        label: 'COLLECT HAFTA',
        text: 'Collect the hafta from Gupta Paan Shop',
        onStart: [{ speaker: 'KAKA (PHONE)', text: 'Sharma paid? Good. Gupta Paan is next, near the Old Market road.' }],
        onDone: [
          { speaker: 'GUPTA', text: 'Tell Kaka this is the last time.' },
          { speaker: 'VICKY', text: 'I’ll pass it on. Probably.' },
        ],
        reward: 1500,
      },
      {
        type: 'interact',
        char: 0,
        marker: LANDMARKS.shopAuto,
        radius: 3.2,
        label: 'COLLECT HAFTA',
        text: 'Collect the hafta from Rafiq Auto Works',
        onDone: [
          { speaker: 'RAFIQ', text: 'Business is slow, Vicky. Twenty percent less this week.' },
          { speaker: 'VICKY', text: 'I’ll cover the difference. Don’t tell Kaka.' },
        ],
        reward: 1500,
      },
      {
        type: 'interact',
        char: 0,
        marker: LANDMARKS.kakaGarage,
        radius: 3.2,
        label: 'TALK TO KAKA',
        text: 'Return the cash to Kaka at the garage',
        onDone: [
          { speaker: 'KAKA', text: 'Not bad. But we have a problem. Seth’s men took your mother’s shop deed. Forged transfer.' },
          { speaker: 'VICKY', text: 'Then I’ll get it back.' },
          { speaker: 'KAKA', text: 'The proof is in a ledger at Seth Docks. Sit tight. I’ll call you.' },
        ],
      },
    ],
    reward: 15000,
  },
  // -------------------------------------------------------------------------
  {
    id: 'paper-trail',
    title: 'Paper Trail',
    lead: 1,
    startChar: 1,
    startMarker: LANDMARKS.meeraSafehouse,
    startLabel: 'MEERA’S SAFEHOUSE',
    startRadius: 3.0,
    startDialogue: [
      { speaker: 'MEERA', text: 'Ishaan, I’m finishing what you started.' },
      { speaker: 'MEERA', text: 'Salim says he saw Seth’s white SUV near Surya Bazar. Start there.' },
    ],
    steps: [
      {
        type: 'enter',
        char: 1,
        marker: LANDMARKS.bazarContact,
        radius: 3.2,
        text: 'Meet Ishaan’s informant at Surya Bazar',
        onDone: [
          { speaker: 'SALIM', text: 'Seth’s white SUV stops here every Tuesday. Same driver. Same time.' },
          { speaker: 'SALIM', text: 'Gupta Paan’s camera caught it. Go check the footage.' },
        ],
      },
      {
        type: 'interact',
        char: 1,
        marker: LANDMARKS.cctv,
        radius: 3.0,
        label: 'CHECK CCTV FOOTAGE',
        text: 'Check the CCTV footage at Gupta Paan',
        onDone: [
          { speaker: 'MEERA', text: 'Same SUV. Same driver. Ishaan was following it the night he died.' },
          { speaker: 'GUPTA', text: 'If Seth finds out I showed you—' },
          { speaker: 'MEERA', text: 'He won’t. And Gupta — call the cops. Tell them a woman is asking questions at the Promenade.' },
        ],
      },
      {
        type: 'interact',
        char: 1,
        marker: LANDMARKS.burnedSuv,
        radius: 3.2,
        label: 'SEARCH THE WRECK',
        text: 'Search the burned SUV near Marine Promenade',
        alarm: 1,
        onDone: [
          { speaker: 'MEERA', text: 'VIN matches the SUV. Registered to Seth Docks.' },
          { speaker: 'POLICE RADIO', text: 'Control to all units: suspicious ex-officer at the Promenade. Bring her in.' },
        ],
      },
      {
        type: 'wantedZeroEnter',
        char: 1,
        marker: LANDMARKS.meeraSafehouse,
        radius: 3.5,
        text: 'Lose the police, then return to the safehouse',
        onDone: [
          { speaker: 'MEERA', text: 'Sold to Seth Docks two weeks ago. Got you, Rajveer.' },
          { speaker: 'MEERA', text: 'One more piece — his payment records. I know someone who can reach them.' },
        ],
      },
    ],
    reward: 20000,
  },
  // -------------------------------------------------------------------------
  {
    id: 'firewall',
    title: 'Firewall',
    lead: 2,
    startChar: 2,
    startMarker: LANDMARKS.kalpanaStart,
    startLabel: 'KALPANA PLAZA',
    startRadius: 2.8,
    startDialogue: [
      { speaker: 'DEV', text: 'Kalpana’s audit flagged twelve shell companies. All owned by Seth. And I’m suspended for asking.' },
      { speaker: 'MEERA (PHONE)', text: 'Dev? I’m the one who sent you the files. I need that ledger before they wipe it.' },
      { speaker: 'DEV', text: 'Server terminal’s in the plaza. Give me five minutes.' },
    ],
    steps: [
      {
        type: 'hold',
        char: 2,
        marker: LANDMARKS.kalpanaTerminal,
        radius: 2.8,
        holdTime: 2.8,
        label: 'DOWNLOAD LEDGER',
        text: 'Download Seth’s ledger from the plaza server terminal',
        onStart: [{ speaker: 'DEV', text: 'Quiet. Walk like you still work here.' }],
        onDone: [
          { speaker: 'DEV', text: 'Twelve shell companies. One final payment — tonight, at Seth Docks.' },
          { speaker: 'ALARM', text: 'Security has been alerted. Kalpana’s client wants that data back.' },
        ],
        alarm: 2,
      },
      {
        type: 'wantedZeroEnter',
        char: 2,
        marker: LANDMARKS.bazarContact,
        radius: 3.5,
        text: 'Lose the police, then deliver the hard drive at Surya Bazar',
        onDone: [
          { speaker: 'MEERA', text: 'I’m Meera. Ishaan was my brother. If this ledger is real, Seth is finished.' },
          { speaker: 'DEV', text: 'Every rupee is in there. There’s a final payment scheduled at Seth Docks tonight.' },
          { speaker: 'MEERA', text: 'Then that’s where we end it.' },
        ],
      },
    ],
    reward: 25000,
  },
  // -------------------------------------------------------------------------
  {
    id: 'sagarpur-job',
    title: 'The Sagarpur Job',
    lead: 0,
    startChar: 0,
    startMarker: LANDMARKS.docksGate,
    startLabel: 'SETH DOCKS',
    startRadius: 4.2,
    startDialogue: [
      { speaker: 'VICKY', text: 'One van, three people, and a warehouse full of Seth’s secrets. What could go wrong?' },
      { speaker: 'KAKA (PHONE)', text: 'Van’s at the garage. Fuelled, fake plates, and don’t scratch it.' },
    ],
    steps: [
      {
        type: 'driveEnter',
        char: 0,
        marker: LANDMARKS.docksGate,
        radius: 5.5,
        label: 'DRIVE INTO THE MARKER',
        text: 'Drive the getaway van to Seth Docks',
        hint: 'Press 1 to switch to Vicky',
        onStart: [{ speaker: 'KAKA (PHONE)', text: 'Van’s at the garage. Bring it round to Seth Docks. Dev and Meera are already moving.' }],
        onDone: [{ speaker: 'VICKY', text: 'I’m at the gate. Dev, Meera — you’re up.' }],
      },
      {
        type: 'hold',
        char: 2,
        marker: LANDMARKS.docksVault,
        radius: 2.6,
        holdTime: 2.6,
        label: 'HACK THE VAULT',
        text: 'Switch to Dev and hack the vault terminal',
        hint: 'Press 3 to switch to Dev',
        onStart: [{ speaker: 'DEV', text: 'Their vault runs on Kalpana software. Of course it does.' }],
        onDone: [
          { speaker: 'DEV', text: 'Downloading... and done. Alarm’s tripped. Time to go.' },
          { speaker: 'ALARM', text: 'Seth Docks security has called the police. Every cruiser in Suryapur is coming.' },
        ],
        alarm: 3,
      },
      {
        type: 'interact',
        char: 1,
        marker: LANDMARKS.docksOffice,
        radius: 2.6,
        label: 'GRAB THE FILES',
        text: 'Switch to Meera and grab the original files from Seth’s office',
        hint: 'Press 2 to switch to Meera',
        onStart: [{ speaker: 'MEERA', text: 'Ishaan never got to see this. I will.' }],
        onDone: [{ speaker: 'MEERA', text: 'Got them. Vicky, bring the van around!' }],
      },
      {
        type: 'enter',
        char: 0,
        marker: LANDMARKS.promenadeEnd,
        radius: 5.5,
        text: 'Switch to Vicky and escape to Marine Promenade',
        hint: 'Press 1 to switch to Vicky',
        onStart: [{ speaker: 'VICKY', text: 'Van’s running. Everybody out of the docks!' }],
        onDone: [],
      },
    ],
    reward: 90000,
  },
];

export const CHARACTER_NAMES = ['Vicky', 'Meera', 'Dev'];
