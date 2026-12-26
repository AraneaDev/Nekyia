# Changelog

## [1.7.4](https://github.com/AraneaDev/Nekyia/compare/v1.7.3...v1.7.4) (2026-12-26)


### Fixes

* keep every ground grey in 256 colors ([#137](https://github.com/AraneaDev/Nekyia/issues/137)) ([08ea4bf](https://github.com/AraneaDev/Nekyia/commit/08ea4bf363a54bf5d5035006b487c29c5cdfd9cc))
* stripe rows in grey where a terminal has 256 colors ([#135](https://github.com/AraneaDev/Nekyia/issues/135)) ([53dc5f7](https://github.com/AraneaDev/Nekyia/commit/53dc5f7fc2948a428fc6a94783509e02b5828186))

## [1.7.3](https://github.com/AraneaDev/Nekyia/compare/v1.7.2...v1.7.3) (2026-12-25)


### Fixes

* line up the launch line, the empty list and the status colours in the picker ([#131](https://github.com/AraneaDev/Nekyia/issues/131)) ([0820cb7](https://github.com/AraneaDev/Nekyia/commit/0820cb7f1aa5cc9e8f1b0b62d18668b810c6b34e))

## [1.7.2](https://github.com/AraneaDev/Nekyia/compare/v1.7.1...v1.7.2) (2026-12-25)


### Fixes

* take the colours from the shared AraneaDev UI kit ([#129](https://github.com/AraneaDev/Nekyia/issues/129)) ([7259cac](https://github.com/AraneaDev/Nekyia/commit/7259cac814644901d41e2678ccfc9ab1a5eddbec))

## [1.7.1](https://github.com/AraneaDev/Nekyia/compare/v1.7.0...v1.7.1) (2026-12-24)


### Fixes

* keep the list still when a refresh ends just as something opens ([720fd47](https://github.com/AraneaDev/Nekyia/commit/720fd476ecb1920d0c7d8d3660330de90dcdd723))

## [1.7.0](https://github.com/AraneaDev/Nekyia/compare/v1.6.1...v1.7.0) (2026-12-24)


### Features

* list and add up sessions from the shell, and teach agents to search them ([cab13f3](https://github.com/AraneaDev/Nekyia/commit/cab13f3c5159ee6d75c0ac34cc5c79cbe2edc1d0))


### Fixes

* show ids that always find their session, and finish the pages about the new commands ([7a46e65](https://github.com/AraneaDev/Nekyia/commit/7a46e652cae65e5043f6911ea4c43d503ebd1f44))

## [1.6.1](https://github.com/AraneaDev/Nekyia/compare/v1.6.0...v1.6.1) (2026-12-23)


### Fixes

* make the demo media in a private directory, whatever the PATH holds ([94d48e0](https://github.com/AraneaDev/Nekyia/commit/94d48e0f9785c6baa409d19e0e208ee52b2869fa))
* show the scan again after fg, and find from where you are in older sessions ([6a8c09a](https://github.com/AraneaDev/Nekyia/commit/6a8c09a43dd09239ddd78cbfb8c3a9aeb63802e1))

## [1.6.0](https://github.com/AraneaDev/Nekyia/compare/v1.5.1...v1.6.0) (2026-12-23)


### Features

* give the history the whole screen to work with ([863215c](https://github.com/AraneaDev/Nekyia/commit/863215cef680044831c431d31f9c31186a5ae896))
* open the picker at once and refresh the index beside it ([ec17e3c](https://github.com/AraneaDev/Nekyia/commit/ec17e3cd96dd970b8748a00252eafd2be7886cdf))
* refresh the index in a process of its own ([44a098b](https://github.com/AraneaDev/Nekyia/commit/44a098bb1bb94c8bf1450a79360209e3baf86e99))
* resume one session by the start of its uid ([6f1fed9](https://github.com/AraneaDev/Nekyia/commit/6f1fed93a21d70b107879af63c2c667132e3feee))
* **tui:** add a file for the picker layout ([3bb6a3a](https://github.com/AraneaDev/Nekyia/commit/3bb6a3af303d0b1b8ef999530d49df3aa9dd8b15))
* **tui:** compute the new picker geometry ([5bec14a](https://github.com/AraneaDev/Nekyia/commit/5bec14ab84359a9821bd91eae9b170471f64d784))
* **tui:** list projects with their session counts ([1750d8d](https://github.com/AraneaDev/Nekyia/commit/1750d8dba332b0c77943f157a0662c81ce9a7373))
* **tui:** make markdown readable in the preview ([0940e63](https://github.com/AraneaDev/Nekyia/commit/0940e634d64d5b5bf9a00cd696eba6ff37d189ae))
* **tui:** read which files a session edited ([09fdd78](https://github.com/AraneaDev/Nekyia/commit/09fdd78f3985c52d17018cc73197dd26a8c39b03))
* **tui:** show sessions as a logbook beside their conversation ([29099d3](https://github.com/AraneaDev/Nekyia/commit/29099d3e89a3c19b66085b8770c1459d3b61dfa1))
* **tui:** show sessions in a table with figures and cards ([3ae6ac5](https://github.com/AraneaDev/Nekyia/commit/3ae6ac553d12a96563e50cfb502e01b3f576375a))
* **tui:** switch projects and arrange panes from the keyboard ([dda171a](https://github.com/AraneaDev/Nekyia/commit/dda171aae0aeeda89a5b0aa6647f6bc51a8e8bec))


### Fixes

* address the review of the background refresh ([652e468](https://github.com/AraneaDev/Nekyia/commit/652e468046144eee92bae591026c2704ebfa2a7e))
* address the review of the picker ([253f851](https://github.com/AraneaDev/Nekyia/commit/253f851c3f3ffbe27901b226f4d23b72bb51efd5))
* clear up the small points left over from the redesign ([423b187](https://github.com/AraneaDev/Nekyia/commit/423b187cc58f549fee35d222126584e078733e60))
* **cli:** show picker indexing on its own screen ([f53f934](https://github.com/AraneaDev/Nekyia/commit/f53f93438d81b8aa6e66821c7a75944bf98d192e))
* find hits quickly in long histories, and title old sessions by their first real line ([fb80005](https://github.com/AraneaDev/Nekyia/commit/fb80005ad923e8b7be23b36c36a2a0aeee6f363d))
* find what shows in the history instead of the marks behind it ([38a4287](https://github.com/AraneaDev/Nekyia/commit/38a4287e7264fe1aef400287ca7c73351a3bff69))
* **index:** keep injected text out of titles ([c1ebfe9](https://github.com/AraneaDev/Nekyia/commit/c1ebfe9a2835f4d8c413f9c344065d3f77fc5f64))
* **index:** leave out messages the user did not type ([9bda978](https://github.com/AraneaDev/Nekyia/commit/9bda978f11a9601273ae5e970b3f712cee3c8f1e))
* **index:** title sessions from their first prompt wherever it is ([a404475](https://github.com/AraneaDev/Nekyia/commit/a404475b6c6eef09d02838ed3d6b3b41db8ab86b))
* **index:** title sessions whose source is gone ([774fda3](https://github.com/AraneaDev/Nekyia/commit/774fda3e67826108588d9b353ead2dbacc2cf00a))
* let a newer refresh take over from an older one ([c597db2](https://github.com/AraneaDev/Nekyia/commit/c597db220f70669f44ea5aaf226f33f852c822ae))
* print launch commands that are safe to paste ([8209a03](https://github.com/AraneaDev/Nekyia/commit/8209a0322866c24af48d54ca6873d825ae5058fc))
* say in the history what enter really does, and leave the shell alone while suspended ([2dc28d1](https://github.com/AraneaDev/Nekyia/commit/2dc28d188634c12135c09fb44c005fab10e7f924))
* **tui:** give the picker more room and count prompts honestly ([b2c82c4](https://github.com/AraneaDev/Nekyia/commit/b2c82c4723d185e4e8269724bb8760e084abff25))
* **tui:** keep the names of the columns above a single result ([9b27051](https://github.com/AraneaDev/Nekyia/commit/9b27051f8c89e144a329fd96f7da13d3d905c7be))
* **tui:** show a short list whole in a large window ([c1bed6a](https://github.com/AraneaDev/Nekyia/commit/c1bed6a49946523fc937ed6546c9851f1156c658))
* **tui:** show the whole reason a session cannot open ([20732bc](https://github.com/AraneaDev/Nekyia/commit/20732bc8fe60384b553fce79b0de9844d33fe5b6))
* **tui:** tell projects of one name apart and keep one-line code blocks ([fbdf364](https://github.com/AraneaDev/Nekyia/commit/fbdf3640a44ab28bb691f2a4604e9e441895ee02))


### Performance

* read transcripts over four times as fast ([6c87165](https://github.com/AraneaDev/Nekyia/commit/6c871656d4345838acd957514cd48d036585d9ce))
* **tui:** run React in production mode ([60ac4d6](https://github.com/AraneaDev/Nekyia/commit/60ac4d668407a71196ad38e0e215a2a788f82392))


### Refactoring

* add a screen session for indexing ([32bdb40](https://github.com/AraneaDev/Nekyia/commit/32bdb40174ec894e8856479821306ffddd9f5961))
* let callers receive reindex errors ([ed50588](https://github.com/AraneaDev/Nekyia/commit/ed505885e5f42337f51cea76072def618f87d1b4))
* measure the consent text before using the indexing screen ([04c1572](https://github.com/AraneaDev/Nekyia/commit/04c1572b25674031eb94bfaa002ed179ddf36ab1))
* size the consent text for any session count ([b5525df](https://github.com/AraneaDev/Nekyia/commit/b5525df7482a95c622ddcbf3d566b9e86b8eff16))
* size the consent text for its longest counts ([9d54021](https://github.com/AraneaDev/Nekyia/commit/9d5402112689a4dfe385254d61755d59876b95a0))

## [1.5.1](https://github.com/AraneaDev/Nekyia/compare/v1.5.0...v1.5.1) (2026-12-13)


### Fixes

* **cli:** handle damaged JSONL transcripts with optional repair and in-picker warnings ([#110](https://github.com/AraneaDev/Nekyia/issues/110)) ([45f6da5](https://github.com/AraneaDev/Nekyia/commit/45f6da57bcc9e6d690ca90e3b58ab73d33e3e809))

## [1.5.0](https://github.com/AraneaDev/Nekyia/compare/v1.4.1...v1.5.0) (2026-12-13)


### Features

* add indexing estimates and a responsive session picker ([#108](https://github.com/AraneaDev/Nekyia/issues/108)) ([f5002eb](https://github.com/AraneaDev/Nekyia/commit/f5002ebec559dd3fdf3dd0302ee07fe4b6c998fd))

## [1.4.1](https://github.com/AraneaDev/Nekyia/compare/v1.4.0...v1.4.1) (2026-11-06)


### Fixes

* harden passage index validation and bound title passages ([#103](https://github.com/AraneaDev/Nekyia/issues/103)) ([0bf67a5](https://github.com/AraneaDev/Nekyia/commit/0bf67a591bbe9506b49458d4b0f520652a632117))

## [1.4.0](https://github.com/AraneaDev/Nekyia/compare/v1.3.2...v1.4.0) (2026-11-06)


### Features

* improve search relevance with matching passages ([#95](https://github.com/AraneaDev/Nekyia/issues/95)) ([c3ed407](https://github.com/AraneaDev/Nekyia/commit/c3ed4073a1f41b94de13fded49818607a429368a))
* index compressed transcripts and retain bounded assistant text ([#94](https://github.com/AraneaDev/Nekyia/issues/94)) ([34de916](https://github.com/AraneaDev/Nekyia/commit/34de91676377cf01c94be06f117a5fe8f756edd7))

## [1.3.2](https://github.com/AraneaDev/Nekyia/compare/v1.3.1...v1.3.2) (2026-11-06)


### Fixes

* **tui:** keep the search field responsive on large indexes ([#96](https://github.com/AraneaDev/Nekyia/issues/96)) ([453ffd6](https://github.com/AraneaDev/Nekyia/commit/453ffd6d1f421d7c091fbb115c39474e78333e6f))

## [1.3.1](https://github.com/AraneaDev/Nekyia/compare/v1.3.0...v1.3.1) (2026-10-11)

### Fixes

* **ci:** isolate responsive layout cases by terminal size to avoid the macOS test timeout ([f1c8203](https://github.com/AraneaDev/Nekyia/commit/f1c82036493356f5ba3a8fbec6bfa7453409e6f7))

## [1.3.0](https://github.com/AraneaDev/Nekyia/compare/v1.2.0...v1.3.0) (2026-10-08)


### Features

* improve picker UX and add time-range filtering ([4361da4](https://github.com/AraneaDev/Nekyia/commit/4361da448d5cf23d697db921bfd2a648b9545a4f))
* **tui:** replace per-filter Reset rows with an inline ctrl+r hint ([9876197](https://github.com/AraneaDev/Nekyia/commit/9876197b350081ed30c4a706a6fb487c28194747))


### Fixes

* **config:** read user storage through symlinked ancestor directories ([e7475f3](https://github.com/AraneaDev/Nekyia/commit/e7475f37cf2e8b9e737a810832e0e6d73b15c5b3))
* **tui:** let the reader scroll past turn headings and polish picker styling ([19094f6](https://github.com/AraneaDev/Nekyia/commit/19094f6b62768acadf77aef6c483cedd2f4dfb29))
* **tui:** rename reader line module that collided with History.tsx on case-insensitive file systems ([ea4f36a](https://github.com/AraneaDev/Nekyia/commit/ea4f36a5745e194ea6a7d096f27e12d635c0d0ec))


### Refactoring

* **tui:** compute launch checks once per selection and drop dead preview code ([df5160e](https://github.com/AraneaDev/Nekyia/commit/df5160e6ec2800a5e116a25e386586b7a78da779))

## [1.2.0](https://github.com/AraneaDev/Nekyia/compare/v1.1.1...v1.2.0) (2026-09-22)


### Features

* add agent-friendly context exports ([fd504fc](https://github.com/AraneaDev/Nekyia/commit/fd504fc44c49de7c031207eb2300cf5384839281))


### Fixes

* address agent context review findings ([1a06f9d](https://github.com/AraneaDev/Nekyia/commit/1a06f9d7cb3b8662b2212119ac68d19db1894fbb))
* support modern ffmpeg media capture ([e046089](https://github.com/AraneaDev/Nekyia/commit/e0460891ac2b93488d431d0c104bbd22b97ab580))

## [1.1.1](https://github.com/AraneaDev/Nekyia/compare/v1.1.0...v1.1.1) (2026-09-18)


### Fixes

* **codex:** re-read only Codex sessions for the branch change ([db17049](https://github.com/AraneaDev/Nekyia/commit/db170493bd5986362b4764e26753d2ae5eb17992))
* **codex:** read the branch Codex records for each session ([5460ecb](https://github.com/AraneaDev/Nekyia/commit/5460ecba1bf5452a49ff77215a8bbdc032d3ae81))

## [1.1.0](https://github.com/AraneaDev/Nekyia/compare/v1.0.2...v1.1.0) (2026-09-18)


### Features

* **clients:** open Codebuff chats in Freebuff too ([db2f7e0](https://github.com/AraneaDev/Nekyia/commit/db2f7e0a77808aef5160fa53dbd68203f423bc8e))
* **clients:** read and resume Cursor sessions ([7245eae](https://github.com/AraneaDev/Nekyia/commit/7245eae6d906d8daede6627a60f23c04abf2bcd2))
* **clients:** read goose sessions ([5134bdf](https://github.com/AraneaDev/Nekyia/commit/5134bdffd2a804bd70debd326711a7d20c132d4f))
* **cli:** follow the chosen client in last and search ([6bca17b](https://github.com/AraneaDev/Nekyia/commit/6bca17bd9d1c0fc8bc81ac57e71105eae6236508))
* **config:** remember which client opens a shared store ([a2f4fed](https://github.com/AraneaDev/Nekyia/commit/a2f4fede264114b9b0877b3d12ff66b9ea49ed4d))
* **core:** plan a launch through the chosen launcher ([775e3d0](https://github.com/AraneaDev/Nekyia/commit/775e3d0db6d12dd9f132c2903dc6a0db145f3e17))
* **core:** resolve which client opens a shared store ([8bca767](https://github.com/AraneaDev/Nekyia/commit/8bca76737a745336aeae5a54a2413da06350102c))
* **formats:** discover Cursor chats ([046455a](https://github.com/AraneaDev/Nekyia/commit/046455a9fe8ede8a56a5d5a7e592fb14fcdadb5d))
* **formats:** read Cursor transcripts ([6982a36](https://github.com/AraneaDev/Nekyia/commit/6982a36bfc0f2abc64c35e65dce41391cbc15b7f))
* **manifests:** let a store name more than one client to open it ([7a61046](https://github.com/AraneaDev/Nekyia/commit/7a61046db39b660ff44aa3da4b5e282dec4a32fe))
* **query:** show which client a shared store opens in ([caecc9a](https://github.com/AraneaDev/Nekyia/commit/caecc9a0f8867041d008dd38c17afd4da14126f1))
* **tui:** choose between Codebuff and Freebuff, and flip with ctrl+l ([e796798](https://github.com/AraneaDev/Nekyia/commit/e796798d355721406c40586a73c2c7f215bd4ae6))


### Fixes

* **cursor:** a duplicate path at the file cap no longer marks truncated ([e70276c](https://github.com/AraneaDev/Nekyia/commit/e70276c3b9660aca8788898714af47e3024620cc))
* **cursor:** fall back to prompt history when a transcript holds no text ([c9b4b4b](https://github.com/AraneaDev/Nekyia/commit/c9b4b4b9262b564d2e65528a38d0e4e0aaaab90d))
* **doctor:** report resume capability that lives in a launcher ([3ad5ba5](https://github.com/AraneaDev/Nekyia/commit/3ad5ba52ec5c80f9fe923b8abc6f4b3fd43e4859))
* **doctor:** report resume only where the tier would plan it ([7615bb9](https://github.com/AraneaDev/Nekyia/commit/7615bb9dc5d4dbb2275414e2a7fdfa9d639b3ac1))
* **formats:** let the Cursor reader report a vanished store instead of throwing ([84a1aa3](https://github.com/AraneaDev/Nekyia/commit/84a1aa31b670a06470bc6a6556cf7a8fd5a1ec36))
* **manifests:** keep a launcher named __proto__ ([d50edad](https://github.com/AraneaDev/Nekyia/commit/d50edadbf355bf2f5a1c021a5437f164c2662c9d))
* **manifests:** require a brief on every search-tier launcher ([d9c3d93](https://github.com/AraneaDev/Nekyia/commit/d9c3d933bb61ff5bacdae77584a875bf27e45686))
* **search:** stop naming a launcher that was never chosen ([ef032ce](https://github.com/AraneaDev/Nekyia/commit/ef032ce05b25be5c3dbb1af90f4a9babb6551499))
* **timeline:** apply the presentation overlay to --json output ([fadfeb9](https://github.com/AraneaDev/Nekyia/commit/fadfeb94faaa06df84c828c00a95f151d97e9daa))
* **tui:** copy the command of the client the store opens in ([b5363ce](https://github.com/AraneaDev/Nekyia/commit/b5363ce95f93099f57b28f5c254fc6619867ef7e))
* **tui:** name a handoff target by its briefing launcher ([ef9ca37](https://github.com/AraneaDev/Nekyia/commit/ef9ca37e3ef38a2f12254aacad73517a70d444b2))
* **tui:** say no client is chosen, not that Enter will ask ([b21dcb0](https://github.com/AraneaDev/Nekyia/commit/b21dcb09e6c25e819bb010456ee6b7c4e33251a0))
* **tui:** stop naming a client the preview has not chosen yet ([b227aa0](https://github.com/AraneaDev/Nekyia/commit/b227aa0e2124084d327194f3f3a9858469f37554))


### Refactoring

* **core:** resolve a launch in one place, and name the launcher in search --json ([e1c5922](https://github.com/AraneaDev/Nekyia/commit/e1c5922cb48904bb782df3cd03c441c012a0ef4f))
* **formats:** give the Codebuff reader its own module ([35f5b05](https://github.com/AraneaDev/Nekyia/commit/35f5b05f9b3f144fce069c0dc6e32b5b3d5e9c1c))
* **formats:** move the safe-read helpers out of json-dir ([34f31bc](https://github.com/AraneaDev/Nekyia/commit/34f31bc2cdd2baee4940e75b4097263924893381))

## [1.0.2](https://github.com/AraneaDev/Nekyia/compare/v1.0.1...v1.0.2) (2026-09-18)


### Fixes

* ignore release configuration changes ([#74](https://github.com/AraneaDev/Nekyia/issues/74)) ([1529e8f](https://github.com/AraneaDev/Nekyia/commit/1529e8fa49cd68560b698ac9ff8729e3fce655fd))

## [1.0.1](https://github.com/AraneaDev/Nekyia/compare/v1.0.0...v1.0.1) (2026-09-14)


### Fixes

* stop npm stripping both bin entries on publish ([#63](https://github.com/AraneaDev/Nekyia/issues/63)) ([347de80](https://github.com/AraneaDev/Nekyia/commit/347de80d28afadc4c5ea5ff4272f57ae9ceb05a6))

## [1.0.0](https://github.com/AraneaDev/Nekyia/compare/v0.0.20...v1.0.0) (2026-09-14)


### Features

* publish to npm and cut 1.0.0 ([#59](https://github.com/AraneaDev/Nekyia/issues/59)) ([8b9a704](https://github.com/AraneaDev/Nekyia/commit/8b9a704a4096a0b8dc042548649ba7426e230132))

## [0.0.20](https://github.com/AraneaDev/Nekyia/compare/v0.0.19...v0.0.20) (2026-09-14)


### Features

* add cross-client session handoff ([#57](https://github.com/AraneaDev/Nekyia/issues/57)) ([72ea108](https://github.com/AraneaDev/Nekyia/commit/72ea108d4ffe6e4816280ed86529e5069d48db0d))

## [0.0.19](https://github.com/AraneaDev/Nekyia/compare/v0.0.18...v0.0.19) (2026-09-08)


### Continuous integration

* stop cancelling runs outside pull requests ([#55](https://github.com/AraneaDev/Nekyia/issues/55)) ([406997e](https://github.com/AraneaDev/Nekyia/commit/406997e94e07495955b29883d30d129fef836071))

## [0.0.18](https://github.com/AraneaDev/Nekyia/compare/v0.0.17...v0.0.18) (2026-09-08)


### Continuous integration

* cancel superseded runs and give every job a timeout ([#53](https://github.com/AraneaDev/Nekyia/issues/53)) ([7eab039](https://github.com/AraneaDev/Nekyia/commit/7eab03921fb4e0ccfced267bf035e9f81431a68a))

## [0.0.17](https://github.com/AraneaDev/Nekyia/compare/v0.0.16...v0.0.17) (2026-09-05)


### Fixes

* **picker:** stop a fresh index calling itself old ([10e58f8](https://github.com/AraneaDev/Nekyia/commit/10e58f82e94e98f1771f38267b98d474d794234e))

## [0.0.16](https://github.com/AraneaDev/Nekyia/compare/v0.0.15...v0.0.16) (2026-09-05)


### Features

* **picker:** color the index's age and offer to fix it ([b6967d0](https://github.com/AraneaDev/Nekyia/commit/b6967d0b9e5fc66ad6e1929f44579f5f56348776))
* **search:** attribute a collapsed score, and print ids for the commands that need them ([c43e6b7](https://github.com/AraneaDev/Nekyia/commit/c43e6b70b94e71ff763124c7ad756a14dee0b4cb))


### Fixes

* **brief:** carry and trim a handover by whole messages, and say where each ends ([971adef](https://github.com/AraneaDev/Nekyia/commit/971adef2b33f8880c0c3a1fa8e274210a533336e))
* **config:** stop a config nobody can read from widening what is indexed ([3eafceb](https://github.com/AraneaDev/Nekyia/commit/3eafcebe15b1f2ba08b412479bc6141bf4e9a8aa))
* copy a whole first prompt, and record ordered turns in every reader ([239b1dc](https://github.com/AraneaDev/Nekyia/commit/239b1dc3bafe87522b644bf861bf8f8a92d32861))
* **picker:** stop a late clipboard fallback writing into the client's terminal ([c6ca018](https://github.com/AraneaDev/Nekyia/commit/c6ca018ca03b6e2dc18ee2e5a42454e5a67ba3e6))
* re-read a session when what would be extracted from it has changed ([c536c4f](https://github.com/AraneaDev/Nekyia/commit/c536c4f1fa83ef6e08d06dec931f736b01622494))
* resolve relative exclusions, count what indexing committed, read a sidecar once ([954b99a](https://github.com/AraneaDev/Nekyia/commit/954b99ab6619e7bed6c19e00cb047ac7d859ff4f))
* **sqlite:** notice a write-ahead commit, and fingerprint a session on its own row ([591978e](https://github.com/AraneaDev/Nekyia/commit/591978ef35cfd2cdac2f497e3a8dac097c45bc9d))
* stop losing indexed data to a read failure and to a late exclusion ([58b810c](https://github.com/AraneaDev/Nekyia/commit/58b810cdfa45a543ecd9ce755431cbfca454e69a))
* stop search and show migrating the index they are only reading ([28a7384](https://github.com/AraneaDev/Nekyia/commit/28a7384d7eec64ba5c2e4895bef11b47da34abec))


### Documentation

* correct what a plain index already does about exclusions ([bea2c60](https://github.com/AraneaDev/Nekyia/commit/bea2c602aae5c1b747b5f96186c6b2c1cf7540e1))
* regenerate the README screenshots for the new status line ([e528f23](https://github.com/AraneaDev/Nekyia/commit/e528f23e2178a839216112dfbdbff7b0247c6d12))


### Tests

* **cli:** pin the exit code of every rejected invocation, not just its message ([8bbc9de](https://github.com/AraneaDev/Nekyia/commit/8bbc9de1dbc4313a8801ca77c9ba87365a040235))
* **cli:** state the argument contract that --ids added to it ([ea3b995](https://github.com/AraneaDev/Nekyia/commit/ea3b9951f75f7879f718b2cdd374f079eb1fe319))
* **config:** time the lock wait, not the interpreter that starts around it ([a2100ff](https://github.com/AraneaDev/Nekyia/commit/a2100ffe5a182bf5cfff7d9d8bfd82ef1436dc8b))


### Refactoring

* **cli:** decide the argument contract apart from running it ([ac9de20](https://github.com/AraneaDev/Nekyia/commit/ac9de20809e2e8f478556e2283cc9fa8a6564d35))

## [0.0.15](https://github.com/AraneaDev/Nekyia/compare/v0.0.14...v0.0.15) (2026-08-31)


### Documentation

* point the badge at the renamed /tools section ([#37](https://github.com/AraneaDev/Nekyia/issues/37)) ([8604a12](https://github.com/AraneaDev/Nekyia/commit/8604a128700e14369a2bc25c0c7fbc7e9cf94296))

## [0.0.14](https://github.com/AraneaDev/Nekyia/compare/v0.0.13...v0.0.14) (2026-08-30)


### Features

* add nekyia timeline for directory file history ([7a64346](https://github.com/AraneaDev/Nekyia/commit/7a64346c20b357ed5be0541636c826aa38a49781))
* add schema version 4 for ordered file events ([a44b33d](https://github.com/AraneaDev/Nekyia/commit/a44b33d5426298b740bf7bdab4c2dde64ee70833))
* ask git which files it already has ([167b97c](https://github.com/AraneaDev/Nekyia/commit/167b97c67e0fcf32e35ec847a9566d2069d185f5))
* query file events under a directory ([6654217](https://github.com/AraneaDev/Nekyia/commit/665421707cf64065537058430563e8bcc88a001a))
* read operation kinds from claude and codex tool calls ([727f667](https://github.com/AraneaDev/Nekyia/commit/727f667b8722c66d52ee2c3fa199ce60aabd9900))
* show file operations in order when inspecting a session ([ad9f9d5](https://github.com/AraneaDev/Nekyia/commit/ad9f9d57802127fe90bcc78dceb6300ad91091a4))
* store ordered file events for a hydrated session ([518b08b](https://github.com/AraneaDev/Nekyia/commit/518b08bf02ba361a460440ab9dc138fd63160f5c))


### Fixes

* address Coderabbit review feedback ([e537b43](https://github.com/AraneaDev/Nekyia/commit/e537b43429bebe917795f2277701480e24f298c0))
* keep the file event log independent of the file cap ([aac0fc3](https://github.com/AraneaDev/Nekyia/commit/aac0fc36cf51da8f090dfc32fbd9748e13138be9))
* keep the file list complete past the event cap ([d674cff](https://github.com/AraneaDev/Nekyia/commit/d674cff67bebf7590a7cb756e2c333ee7b1ea42f))
* make the timeline honest about what it prints ([93e366e](https://github.com/AraneaDev/Nekyia/commit/93e366e066750ac7bb4a608b51c2ff5f77bcb5c4))
* treat null stdout as unreadable output ([0498b1c](https://github.com/AraneaDev/Nekyia/commit/0498b1c3ff7c9c44d98b8c8b6beb24f03cf346a9))


### Performance

* serve directory candidates from the path indices ([7c77004](https://github.com/AraneaDev/Nekyia/commit/7c7700415073d6e82574b7bccd0118c55ebfcff2))


### Documentation

* count only path-naming calls in the recovery census ([60ca140](https://github.com/AraneaDev/Nekyia/commit/60ca140030dd3280c1bace050d9a229642807df6))
* keep the census evidence at the decision it supports ([bba9502](https://github.com/AraneaDev/Nekyia/commit/bba9502de2b558e3dddb5f44446d172c476cca20))
* measure per-file recovery coverage against git ([0c779b5](https://github.com/AraneaDev/Nekyia/commit/0c779b5f8abc57ca23de9849aaf95c2eaceaeb06))
* measure what session stores can actually recover ([042e28f](https://github.com/AraneaDev/Nekyia/commit/042e28f722576864b7dd9321bc032fb7aab9fe99))
* resolve coderabbit docstring review comments ([fe0abea](https://github.com/AraneaDev/Nekyia/commit/fe0abea05a9c8bff76aaf69e5b2cb2fe81041b55))
* rewrite generic docstrings with context-aware descriptions ([904f434](https://github.com/AraneaDev/Nekyia/commit/904f434582f51d917cec604f15f706c882583149))
* say that a session can be asked what it did ([a8aef43](https://github.com/AraneaDev/Nekyia/commit/a8aef432ba2567c8a91a0f462ce23b2882183266))
* scope the census conclusions to the store it measured ([5b6df31](https://github.com/AraneaDev/Nekyia/commit/5b6df3164691862841826a06f3dda3c7370993e5))
* show what a timeline looks like ([5548fd4](https://github.com/AraneaDev/Nekyia/commit/5548fd4af8c0b266a3d52f68965b2cb81b44b804))

## [0.0.13](https://github.com/AraneaDev/Nekyia/compare/v0.0.12...v0.0.13) (2026-08-28)


### Continuous integration

* move off the actions still running on Node 20 ([#33](https://github.com/AraneaDev/Nekyia/issues/33)) ([c0bb447](https://github.com/AraneaDev/Nekyia/commit/c0bb44793a5d761d844471e1c5f620dd22939d93))

## [0.0.12](https://github.com/AraneaDev/Nekyia/compare/v0.0.11...v0.0.12) (2026-08-27)


### Documentation

* link the README to the project page ([c4f2105](https://github.com/AraneaDev/Nekyia/commit/c4f21053a790875a50bf6c8629341e7d5fcd5304))

## [0.0.11](https://github.com/AraneaDev/Nekyia/compare/v0.0.10...v0.0.11) (2026-08-25)


### Documentation

* keep one key table, and correct what the rest claimed ([dedd020](https://github.com/AraneaDev/Nekyia/commit/dedd020a85b51952bcbd194c53715d9f2414493b))

## [0.0.10](https://github.com/AraneaDev/Nekyia/compare/v0.0.9...v0.0.10) (2026-08-25)


### Documentation

* describe the picker as it now behaves ([54b0e58](https://github.com/AraneaDev/Nekyia/commit/54b0e581ed925a2dad64d724e1a0ec25fc11c9b8))

## [0.0.9](https://github.com/AraneaDev/Nekyia/compare/v0.0.8...v0.0.9) (2026-08-25)


### Features

* **cli:** ask which sessions touched one exact file ([ada4d96](https://github.com/AraneaDev/Nekyia/commit/ada4d9621221e3aaa6578564179f018f563f2176))
* **picker:** open where the sessions are, and offer only the clients you have ([3bfb9a4](https://github.com/AraneaDev/Nekyia/commit/3bfb9a40d70bacf7744f41633dbc0d6c81b275ac))


### Fixes

* **codex:** recover the files a patch call touched ([e338348](https://github.com/AraneaDev/Nekyia/commit/e338348b740e44ba67d4001f995e5164f89b4d8d))

## [0.0.8](https://github.com/AraneaDev/Nekyia/compare/v0.0.7...v0.0.8) (2026-08-25)


### Features

* **picker:** read a session's history as the conversation it was ([a48e680](https://github.com/AraneaDev/Nekyia/commit/a48e6805f6580c59cb51f2f7d8f866a5d718494e))


### Fixes

* **codex:** find the sessions Codex actually writes ([5ccf030](https://github.com/AraneaDev/Nekyia/commit/5ccf030bf3f86131cc388ba3bf98396ad91cbe5a))


### Performance

* **picker:** read the session table once per picker, not once per keystroke ([b8906bf](https://github.com/AraneaDev/Nekyia/commit/b8906bfd716c4ce4da10fdbd1080c68c11e5376f))
* **picker:** stop preparing preview text the pane will not show ([150c363](https://github.com/AraneaDev/Nekyia/commit/150c3638719f3293e1ce8eb2ecedbe0a44d51b6e))

## [0.0.7](https://github.com/AraneaDev/Nekyia/compare/v0.0.6...v0.0.7) (2026-08-25)


### Features

* **doctor:** tell a size cap apart from an unreadable transcript ([aa15d4f](https://github.com/AraneaDev/Nekyia/commit/aa15d4f3c2d14b2376d4c3d10bc46f4ace091b44))


### Fixes

* **brief:** say what the handover left out ([f17b9b4](https://github.com/AraneaDev/Nekyia/commit/f17b9b49ecad740672bf5fa360c5617a1f9a17f8))
* **config:** cover a directory's children, and recover an abandoned guard ([25a6b75](https://github.com/AraneaDev/Nekyia/commit/25a6b75cf013348429a12a9d6331af9c65bce0a0))
* **db:** wait for a concurrent writer instead of failing at once ([ab7df5d](https://github.com/AraneaDev/Nekyia/commit/ab7df5de9ff915e26deb81dfd14ed10c8797c6ed))
* **formats:** charge bytes once, bound recovered paths, and reject unusable ids ([1885f30](https://github.com/AraneaDev/Nekyia/commit/1885f30c3388afc5148a155ac3c92187b5642dc5))
* **formats:** reject an unsafe id taken from a Claude transcript filename ([03db389](https://github.com/AraneaDev/Nekyia/commit/03db3890e6b65c31190256d7886fc1b1544ba19c))
* **index:** stop a failed hydration from erasing a session ([953c43e](https://github.com/AraneaDev/Nekyia/commit/953c43ea13f4d9ed9fe683575d6cc163a15051a7))
* **privacy:** delete excluded sessions instead of only flagging them ([4d085e2](https://github.com/AraneaDev/Nekyia/commit/4d085e252af989cbafe289f483c6ac0a98196b7a))
* **resume:** hand the terminal's signals to the launched client ([fe9536f](https://github.com/AraneaDev/Nekyia/commit/fe9536f6bc5ca56710562168df4b1f914d364f07))
* **search:** sanitize session titles before printing them ([ee496f6](https://github.com/AraneaDev/Nekyia/commit/ee496f65e2733cae0466783f06759087569031a2))
* **tui:** keep the picker honest about what it is showing ([a51ae01](https://github.com/AraneaDev/Nekyia/commit/a51ae01f9a430fc569dee751650b9de26bd6d660))


### Performance

* **cli:** keep ink off the startup path of the plain commands ([0e6deed](https://github.com/AraneaDev/Nekyia/commit/0e6deed1db73427244c0f782e947eca59c9a619d))
* **search:** stop parsing provenance the search path never reads ([475e66d](https://github.com/AraneaDev/Nekyia/commit/475e66d30a13b3653e454023704547e1b5450bb2))


### Tests

* cover the error paths the command layer reports through ([51e805e](https://github.com/AraneaDev/Nekyia/commit/51e805e3b0b005b533c70f06d2c46a1909f6786a))
* resolve temporary roots so macOS symlinks do not fail two tests ([b68e472](https://github.com/AraneaDev/Nekyia/commit/b68e4721331e53eed6e18c9f335cb13dfb252e50))


### Continuous integration

* require a conventional pull request title ([f6ab49e](https://github.com/AraneaDev/Nekyia/commit/f6ab49e6553a382b57cf695f6cc88f4e773f25ef))


### Refactoring

* **config:** drop an origin and a setting nothing could reach ([06f7530](https://github.com/AraneaDev/Nekyia/commit/06f7530e3df9cd838e10edd7dd41c92fcb00a31a))

## [0.0.6](https://github.com/AraneaDev/Nekyia/compare/v0.0.5...v0.0.6) (2026-08-24)


### Features

* find and resume GitHub Copilot CLI sessions ([4d0025c](https://github.com/AraneaDev/Nekyia/commit/4d0025c53b23e38ab7c04e038eed28e8fb55d6c6))


### Fixes

* stop reading stdin while the launched client runs ([2273f62](https://github.com/AraneaDev/Nekyia/commit/2273f62839bd2dc3e9684d78d49ba2d8ff85e7ed))

## [0.0.5](https://github.com/AraneaDev/Nekyia/compare/v0.0.4...v0.0.5) (2026-08-24)


### Features

* give the picker a visual hierarchy ([ba3d3ad](https://github.com/AraneaDev/Nekyia/commit/ba3d3adf5c925b3209e8157e392806a3f88975ce))
* let colour carry meaning in the picker ([98b37b2](https://github.com/AraneaDev/Nekyia/commit/98b37b28e9c482ea3c251a81cf4baec8bcaffa6d))
* let tab narrow to the project you are looking at ([ff8fe65](https://github.com/AraneaDev/Nekyia/commit/ff8fe65763d2eaa0fa06e4e3e1303a3d79ca93e3))
* open a session's history and read through it ([b09481e](https://github.com/AraneaDev/Nekyia/commit/b09481ef55b2fd98cb617829f885473d030239fc))
* say what to do when nothing came up, and where this came from ([d00cc5f](https://github.com/AraneaDev/Nekyia/commit/d00cc5fc3f5f337bacd1e5c85ddcfb1febd42939))
* show the session, not just its name, in the detail view ([1aa057b](https://github.com/AraneaDev/Nekyia/commit/1aa057b3276edb6f2cce028d2280750d672de9ac))
* show where you are in the list, and name the keys again ([ee8d9b5](https://github.com/AraneaDev/Nekyia/commit/ee8d9b5d681d9e4a2c85eafa602c173352a6b00d))


### Fixes

* index what was asked, not what the harness wrote around it ([60f16cf](https://github.com/AraneaDev/Nekyia/commit/60f16cf68bdff55398a4f90d6819bc062b15731c))
* keep the picker inside the terminal it is drawn in ([217803d](https://github.com/AraneaDev/Nekyia/commit/217803d1933ea28962c55ca2a4e52f0c5a5cbd9f))
* lay the picker out against the terminal width too ([32a6e12](https://github.com/AraneaDev/Nekyia/commit/32a6e12d2011d2b3f7a860f6496df4a4ee9a4815))
* put the preview under the list, as the design has it ([b5987ed](https://github.com/AraneaDev/Nekyia/commit/b5987ed78730d7f702c44cea77954689aa924bf2))


### Documentation

* capture every interface state, from the running picker ([e5aefe8](https://github.com/AraneaDev/Nekyia/commit/e5aefe84c0d29c03727fd46de6a74dee8458485a))
* show the picker at the top of the README ([a96022e](https://github.com/AraneaDev/Nekyia/commit/a96022ebe74d1534a8f707a9c1f461fef984d115))

## [0.0.4](https://github.com/AraneaDev/Nekyia/compare/v0.0.3...v0.0.4) (2026-08-24)


### Documentation

* install a release with one command that works ([#4](https://github.com/AraneaDev/Nekyia/issues/4)) ([c4dd68a](https://github.com/AraneaDev/Nekyia/commit/c4dd68a0e6315e277f500ef6e7424b4d98b222c8))

## [0.0.3](https://github.com/AraneaDev/Nekyia/compare/v0.0.2...v0.0.3) (2026-08-24)


### Documentation

* keep the README install version in sync with each release ([#2](https://github.com/AraneaDev/Nekyia/issues/2)) ([96c986c](https://github.com/AraneaDev/Nekyia/commit/96c986c25469f8a30c57fda495d78352a1cb3c00))

## [0.0.2](https://github.com/AraneaDev/Nekyia/compare/v0.0.1...v0.0.2) (2026-08-24)


### Tests

* assert the version invariant instead of the literal 0.0.1 ([8f1c837](https://github.com/AraneaDev/Nekyia/commit/8f1c837ca35b95d95629d8b9edbd2d4d5587e429))
* resolve temp dirs so macOS symlinks keep the suite green ([a6505da](https://github.com/AraneaDev/Nekyia/commit/a6505da57f92861ba929cd930f861dce56d2a8ca))

## 0.0.1 (2026-08-24)

This pre-release is the first public build of Nekyia.

### Features

- Search and rank sessions from six agent CLIs in one local index.
- Resume verified clients and create deterministic handovers for search-tier clients.
- Use an interactive picker or scriptable search, show, doctor, privacy, and indexing commands.
- Keep all indexing and search local, with no network calls, API key, or telemetry.
