# [Portfolio](https://www.petergeis.com)

## How the project is organized

The page is a stack of sections. Each section has one stylesheet and, where it needs one, one script, and the files share the section's name (HTML, CSS, and JS). There are a supporting assets in the `images/` folder.

#### Section links

Parts of the page have their own addresses, listed in `SECTION_LINKS` at the top of `js/core.js`.

| Address | Goes to |
| --- | --- |
| `petergeis.com/#on-the-clock` | Experience timeline (covers everything through Senior design) |
| `petergeis.com/#on-the-clock/class-demo` | Concurrent canvas painter |
| `petergeis.com/#on-the-clock/senior-design` | Payload protection device |
| `petergeis.com/#off-the-clock` | Current PC build (covers everything through More builds) |
| `petergeis.com/#off-the-clock/faceforward` | FaceForward and the glance filter demo |
| `petergeis.com/#contact` | Contact footer |

#### File Structure

| Page section | Stylesheet | Script |
| --- | --- | --- |
| (shared: colors, buttons, top bar) | `css/base.css` | |
| Landing: loader, name, radar pulses that reveal the build photo | `css/hero.css` | `js/hero.js` |
| Introduction | `css/statement.css` | `js/statement.js` |
| Scroll pauses (hold a frame still on screen) | `css/scroll-pause.css` | `js/scroll-pause.js` |
| Field photos map tour tied to scrolling: one place per gesture, a place's photos open together | `css/field-photos.css` | `js/field-photos.js` |
| On the clock / Off the clock panels (full screen) | `css/split.css` | |
| Experience timeline | `css/experience.css` | `js/experience.js` |
| Class demo (painter) | `css/class-demo.css` | `js/painter.js` |
| Senior design | `css/senior-design.css` | |
| Off the clock: My current build (zooming photo, part points) | `css/build-photo.css` | `js/build-photo.js` |
| FaceForward: a two-camera recording with iteractive the sliders for the glance filter on model's recorded scores | `css/faceforward.css` | `js/glance-filter.js`, `js/faceforward-recording.js` |
| More builds: tinker time line and its keyboard and band trays | `css/builds.css` | `js/tinker-trays.js` |
| More builds: ski winch card and the side pane | `css/builds.css` | `js/drawer.js` |
| Toolkit ticker | `css/toolkit.css` | `js/toolkit.js` |
| Credentials (certifications and hands-on qualifications) | `css/credentials.css` | |
| Contact and footer | `css/contact.css` | |
| Phone and tablet layouts, reduced motion | `css/responsive.css` (keep last) | |
| Top bar: current chapter, background on phones | | `js/nav.js` |
| Theme switch: light or dark | | `js/theme.js` |
| Videos that play while on screen (drop test, keyboard) | | `js/video.js` |
| Shared helpers, the one animation loop, in-page links, pausing CSS loops in sections marked `data-offscreen-pause` while they're out of sight | | `js/core.js` |

Other files:

```
index.html            all the page content, with a labeled comment above each section
images/               webp or mp4
fonts/                Epilogue variable font (Fontshare) and its SIL Open Font License
favicon.svg           
favicon.ico           
apple-touch-icon.png  
robots.txt            avoiding scraping, google page rank. 
.gitattributes        keeps line endings consistent between Windows and the repository
```

## Acknowledgments

* **AI Assistance:** Code generation and refactoring assisted by [Claude](https://claude.ai).
* **Coursework:** Based on coursework maintained by Vidoje Mihajlovikj.

