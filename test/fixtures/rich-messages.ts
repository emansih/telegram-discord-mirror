import type * as Td from 'tdlib-types';

/**
 * Two real `messageRichMessage` contents, captured from TDLib 1.8.71 and trimmed:
 * minithumbnails, `local`/`remote` file state, reactions, sender and view counts
 * are dropped; every block, cell, alignment and RichText node is as received.
 *
 * Kept as a `.ts` module (not JSON) for the same reason as ingress-feed.ts: `tsc`
 * does not copy `.json` into `outDir`.
 *
 * The builders below only abbreviate the object literals TDLib produced; they add
 * no structure of their own.
 */

const plain = (text: string): Td.RichText => ({ _: 'richTextPlain', text }) as Td.RichText;
const texts = (...t: Td.RichText[]): Td.RichText => ({ _: 'richTexts', texts: t }) as Td.RichText;
const bold = (text: Td.RichText): Td.RichText => ({ _: 'richTextBold', text }) as Td.RichText;
const italic = (text: Td.RichText): Td.RichText => ({ _: 'richTextItalic', text }) as Td.RichText;
const strike = (text: Td.RichText): Td.RichText =>
  ({ _: 'richTextStrikethrough', text }) as Td.RichText;
const emoji = (id: string, alt: string): Td.RichText =>
  ({ _: 'richTextCustomEmoji', custom_emoji_id: id, alternative_text: alt }) as Td.RichText;
const hashtag = (tag: string): Td.RichText =>
  ({ _: 'richTextHashtag', text: plain(`#${tag}`), hashtag: tag }) as Td.RichText;
const link = (text: string, url: string): Td.RichText =>
  ({ _: 'richTextUrl', text: plain(text), url, is_cached: false }) as Td.RichText;
const para = (text: Td.RichText): Td.PageBlock => ({ _: 'pageBlockParagraph', text }) as Td.PageBlock;

const file = (id: number, size: number): Td.file =>
  ({ _: 'file', id, size, expected_size: size }) as Td.file;
const photoBlock = (sizes: ReadonlyArray<readonly [string, number, number, number, number]>): Td.PageBlock =>
  ({
    _: 'pageBlockPhoto',
    photo: {
      _: 'photo',
      has_stickers: false,
      sizes: sizes.map(([type, id, bytes, width, height]) => ({
        _: 'photoSize',
        type,
        photo: file(id, bytes),
        width,
        height,
      })),
    },
    url: '',
    has_spoiler: false,
  }) as unknown as Td.PageBlock;

type Align = 'Left' | 'Center' | 'Right';
const cell = (text: Td.RichText, header: boolean, align: Align): Td.pageBlockTableCell =>
  ({
    _: 'pageBlockTableCell',
    text,
    is_header: header,
    colspan: 1,
    rowspan: 1,
    align: { _: `pageBlockHorizontalAlignment${align}` },
    valign: { _: 'pageBlockVerticalAlignmentTop' },
  }) as Td.pageBlockTableCell;
const table = (rows: Td.pageBlockTableCell[][], compact: boolean): Td.PageBlock =>
  ({ _: 'pageBlockTable', cells: rows, is_bordered: true, is_striped: false, is_compact: compact }) as Td.PageBlock;

// ---- t.me/RGNNticker/9174 ---------------------------------------------------

const pointsRow = (points: string, action: string): Td.pageBlockTableCell[] => [
  cell(plain(points), false, 'Center'),
  cell(plain(action), false, 'Left'),
];

export const RGNN_9174: { content: Td.MessageContent; date: number; id: number; chatId: number } = {
  id: 9619636224,
  chatId: -1001064978090,
  date: 1795591698,
  content: {
    _: 'messageRichMessage',
    message: {
      _: 'richMessage',
      is_rtl: false,
      is_full: true,
      blocks: [
        photoBlock([
          ['m', 4000, 39031, 320, 320],
          ['x', 4001, 166877, 800, 800],
          ['y', 4002, 238734, 1090, 1090],
        ]),
        para(
          texts(
            bold(texts(emoji('5882032401353283689', '🏴'), plain(' Cygnus Global Deploy is almost here - fight for the Resistance!!'))),
            plain('\n\nOne of the'),
            bold(plain(' last opportunities ')),
            plain('to earn Cygnus Season Points for the Resistance Global Score starts '),
            bold(plain('today at 18:00 UTC!')),
            plain('\n\nA huge amount of '),
            bold(plain('2000 Season points')),
            plain(' are up for grabs and the Resistance urgently needs to '),
            bold(plain('score as many of them')),
            plain(' as possible!\n\n'),
            emoji('5884374142077114788', '🔵'),
            bold(plain(' How to do that?')),
            plain('\n\n'),
            emoji('5882085461379259798', '🔴'),
            bold(plain('Earn Cygnus Reso Points')),
            plain(' by performing following actions:'),
          ),
        ),
        table(
          [
            [cell(plain('Points'), true, 'Center'), cell(plain('Actions'), true, 'Center')],
            pointsRow('+1', " Destroying opponent's resonator (even Machina"),
            pointsRow('+2', 'Capturing a distinct portal'),
            pointsRow('+11', 'Deploying / upgrading a resonator on a distinct portal'),
            pointsRow('+2', 'Deploying 8th resonator on a distinct portal'),
            pointsRow('+7', 'Having a reso on a portal with 2 distinct reso owners'),
            pointsRow('+14', 'Having a reso on a portal with 3 distinct reso owners'),
            pointsRow('+33', 'Having a reso on a portal with 4+ distinct reso owners'),
          ],
          true,
        ),
        para(
          texts(
            emoji('5882085461379259798', '🔴'),
            plain(' A distinct portal means that the points will only be '),
            bold(plain('awarded on each portal once')),
            plain('. ADA / Jarvis do not count as actions!\n\n'),
            emoji('5882164222489534502', '💙'),
            bold(plain(' 2000 Season pts ')),
            plain('will be distributed proportionally to factions based on'),
            bold(plain(' total number of RESO POINTS ')),
            plain('earned by agents of each Faction!!\n\n🏆 '),
            bold(plain('Gain your medals,')),
            plain(' Bronze for 500 pts, Silver for 2,500 pts, Gold for 5,000 pts, VRLA for 100,000 pts and then '),
            bold(plain('continue earning more')),
            plain(' for the Resistance score!!\n'),
            italic(plain("\nIt's time to move, Resistance!")),
            plain('\n\n'),
            emoji('5879501875341955281', 'ℹ️'),
            plain(' '),
            link('Read the full rules here...', 'https://www.ingress.com/news/2026-cygnus-globaldeploy'),
            plain('\n\n'),
            hashtag('CygnusGlobalDeploy'),
            plain(' '),
            hashtag('DeployBlue'),
            plain(' '),
            hashtag('ResistanceUnited'),
            plain(' '),
            hashtag('EveryPointMatters'),
            plain(' '),
            hashtag('EveryAgentCounts'),
            plain(' '),
            hashtag('TogetherWeStand'),
          ),
        ),
      ],
    },
  },
};

// ---- t.me/IUENG/7485 --------------------------------------------------------

const E1 = (): Td.RichText => emoji('5474630589841679834', '🔸');
const E2 = (): Td.RichText => emoji('5474530590118124480', '🔸');
const L = (t: Td.RichText): Td.pageBlockTableCell => cell(t, false, 'Left');

export const IUENG_7485: { content: Td.MessageContent; date: number; id: number; chatId: number } = {
  id: 7848591360,
  chatId: -1001064978090,
  date: 1795308137,
  content: {
    _: 'messageRichMessage',
    message: {
      _: 'richMessage',
      is_rtl: false,
      is_full: true,
      blocks: [
        photoBlock([
          ['m', 4608, 14435, 320, 160],
          ['x', 4609, 49959, 800, 400],
          ['y', 4610, 70335, 1200, 600],
        ]),
        para(bold(plain('Cygnus Shard Storms Result - Day 3/3'))),
        table(
          [
            [
              cell(plain('Shard Site'), true, 'Left'),
              cell(texts(E1(), plain('ENL')), true, 'Left'),
              cell(texts(E2(), plain('RES')), true, 'Left'),
            ],
            [L(texts(E2(), plain('Perth, Australia'))), L(plain('20')), L(bold(plain('30')))],
            [L(texts(E1(), plain('Putrajaya, Malaysia'))), L(bold(plain('20'))), L(plain('10'))],
            [L(texts(E1(), plain('Innsbruck, Austria'))), L(bold(plain('20'))), L(plain('10'))],
            [L(texts(E2(), plain('Málaga, Spain'))), L(plain('0')), L(bold(plain('35')))],
            [
              L(texts(E2(), plain('Concepción, Chile'))),
              L(plain('5')),
              L(texts(bold(strike(plain('25'))), plain(' 20'))),
            ],
            [L(texts(E2(), plain('North Vancouver, Canada'))), L(plain('0')), L(bold(plain('60')))],
            [
              L(texts(E2(), bold(plain('TOTAL')))),
              L(plain('65')),
              L(texts(bold(strike(plain('170'))), plain(' 165'))),
            ],
          ],
          false,
        ),
        para(
          plain(
            'The Enlightened fought hard today, but the Resistance claims todays Shard Storm and closes the gap in the Season score!',
          ),
        ),
        para(
          texts(
            plain('The total Cygnus Season score now stands at '),
            emoji('5474630589841679834', '🔸'),
            plain('1,726.4 ENL - RES 1,552.1 RES'),
            emoji('5453860428645931974', '🔸'),
          ),
        ),
        para(
          texts(
            plain('Source: '),
            link('https://ingress.com/news/2026-cygnus-results', 'https://ingress.com/news/2026-cygnus-results'),
          ),
        ),
        para({ _: 'richTextMention', text: plain('@IUENG'), username: 'IUENG' } as unknown as Td.RichText),
      ],
    },
  },
};
