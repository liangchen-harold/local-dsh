# Local DSH Website Design System

> Source of truth for the website. Page-specific files in `pages/` override this file when present.

**Project:** Local DSH Website
**Direction:** Quiet local-AI utility
**Design dials:** Variance 4/10 · Motion 3/10 · Density 3/10

## Product and layout

- One-screen download landing page when its content fits an ordinary desktop viewport; otherwise the document grows and scrolls naturally.
- Header contains only a GitHub link and the language switcher.
- Left column: large Local DSH wordmark, community disclaimer, one short explanatory paragraph, the currently available macOS download, and three concise benefits.
- Right column: one dominant product screenshot or faithful product preview.
- Desktop composition uses a generous left safe area; the nonessential right edge of the product preview may extend beyond and be clipped by the viewport.
- Responsive layout has exactly two width modes: desktop uses two columns; at 980px and below, content stacks vertically and may scroll.
- In the stacked mode, the header, hero, and product preview span the full viewport width with one consistent 20px inner gutter. Do not cap them inside a narrower centered container.
- Only platforms with an available build are shown; currently this is macOS.
- Keep one source HTML structure. The production build renders the Chinese homepage at `/` and the English homepage at `/en/`; do not maintain duplicated source pages.
- Language choices are crawlable links between the two static URLs. Each built page has localized visible copy, product screenshot, title, description, social metadata, canonical URL, structured data, and reciprocal `hreflang` links.
- The short hero description identifies Local DSH as a local AI Agent client built on DeepSeek Harness and mentions its built-in Agent Loop and on-device inference without turning the hero into a keyword list.

## Color tokens

| Role | Value |
| --- | --- |
| Background | `#070A10` |
| Surface | `#0D121C` |
| Raised surface | `#111827` |
| Brand primary | `#6483ED` |
| Brand highlight | `#AFC2FF` |
| Foreground | `#F4F7FF` |
| Muted text | `#A8B2C4` |
| Subtle text | `#6F7B90` |
| Border | `rgba(166, 184, 225, 0.14)` |
| Strong border | `rgba(167, 190, 255, 0.30)` |
| Success/local state | `#75D5AC` |

Use the project author's NGC 4535 photograph as a square, viewport-covering deep-space background, mirrored horizontally but never vertically. Its side length is always `max(viewport width, viewport height)`, and the square is centered on both axes: landscape screens fill the width and crop the vertical overflow, while portrait screens fill the height and crop the horizontal overflow. Display the photo without any edge feather or transparency mask. Do not add breakpoint-specific image sizes or offsets. A fine grid and localized glow sit above the photo and react promptly to pointer position. Do not introduce rainbow gradients or a visible photo-credit line.

## Corner radius tokens

| Token | Value | Usage |
| --- | --- | --- |
| `--radius-xs` | `5px` | Compact icon controls |
| `--radius-sm` | `8px` | Small buttons, chips, and preview internals |
| `--radius-md` | `10px` | Download buttons, header controls, composer, and popovers |
| `--radius-lg` | `12px` | Main product preview window only |

Circles are reserved for status dots, ambient fields, window controls, and the community disclaimer trigger. Do not use pill-shaped controls elsewhere.

## Typography

- Family: `Inter`, then platform UI sans-serif and CJK system fallbacks.
- Hero: 50–74px desktop, 42–52px mobile; weight 700; gently tightened tracking around `-0.02em`, with a clearly preserved space between `Local` and `DSH`.
- Apply a fully colored technology-blue-to-cyan gradient to `Local` (`#4D8DFF → #3EA9E7 → #36BFD1`); keep `DSH` in the primary foreground color so the local-first value is emphasized.
- Body: 15–18px; regular weight; 1.65–1.72 line height.
- Labels: 9–12px; medium/semibold; increased tracking only for short status labels.
- Keep Chinese and English line lengths short enough to preserve the one-screen layout.

## Components

### Download buttons

- Show only currently available platform builds; use one compact macOS button for now.
- The Apple silicon macOS button links directly to `/assets/local-dsh_aarch64.dmg`; replace that generated file when publishing a new package without changing the stable download URL.
- Track download clicks as the Umami `file-download` event with `file` and `platform` properties. Track the header repository link as `outbound-link` with GitHub destination and repository properties.
- Use content-driven width with compact `8px 16px` padding; keep a minimum height of 50px for a comfortable target.
- Each button uses a reversed white surface with dark text.
- The label stays on one line: `下载 macOS 版`; do not add architecture or package-format explanations.
- Button label size is 14px on desktop and 13px on small screens.
- Hover lifts at most 2px without changing surrounding layout.
- Always provide visible keyboard focus.

### Product preview

- Approximately 16:10 and larger than every other visual element.
- On desktop, prioritize the left copy column and allow the preview's nonessential right edge to leave the viewport instead of compressing the copy.
- On desktop viewports shorter than 760px, keep the preview left-aligned within its visual stage and up to 1000px wide; do not shrink and center it inside unused horizontal space.
- Thin cool border, soft deep shadow, and one restrained blue halo.
- Pointer tilt is limited to about 2 degrees and is disabled for reduced motion.
- Use the supplied accurate product screenshots rather than an HTML mock. Show `screenshot-cn-ns.png` for Chinese and `screenshot-en-ns.png` for English, switching the image together with the site locale.

### Language switcher

- Borderless globe icon control in the top-right corner; no persistent container background or visible label.
- Clicking opens a compact menu containing `中文` and `English`, with a checkmark on the current language.
- Minimum interactive height 44px and a descriptive accessible label.

### Community disclaimer

- A small, muted-gray circle-question icon button aligns inside the top edge of the Local DSH wordmark without rising above it.
- Hover, keyboard focus, and click reveal the same disclosure.
- The control exposes `aria-expanded`, has a visible focus ring, and closes with Escape.
- Show body copy only, without a title: “Local DSH 是由社区独立维护的开源项目，非 DeepSeek 官方产品，与 DeepSeek 无隶属或背书关系。”
- Use a roughly 400px desktop disclosure width so the Chinese copy stays close to two lines; constrain it to the viewport on small screens.

## Motion

- Hero copy: fade and move upward by 12px over about 650ms.
- Keep the hero description within `480px` and use balanced wrapping so its two lines have similar visual length and stay clear of the product preview.
- Product preview: fade and move upward by 16px over about 780ms.
- Hover/focus transitions: 150–220ms.
- Pointer movement softly shifts the background grid, local glow, and ambient color fields.
- Every galaxy, shader, grid, haze, and ambient-light layer is fixed to the viewport and independent of document scrolling; scrolling moves only the page content and must never reveal a decorative layer boundary.
- Paint the fallback space gradient on the root canvas rather than the scrolling body, and clip only horizontal document overflow. Do not vertically clip fixed background layers through the content shell.
- A native WebGL fragment shader samples the complete, horizontally mirrored NGC 4535 image and generates the visible star field from one shared lensed coordinate. The galaxy and every primary star therefore bend with the same direction, strength, and pointer response; the CSS image and stars exist only as a static fallback.
- Keep lensing low-amplitude and radial. Do not add tangential swirl or independently drifting star layers; the pointer response should be noticeable only when watched deliberately, never strong enough to make the large galaxy appear to swim.
- No scroll choreography, autoplay, particles, typing effects, or pulsing CTAs.
- Under `prefers-reduced-motion`, render all elements in their final static state.
- Cap shader pixel density, render at roughly 30fps, and retain the CSS background as the no-WebGL fallback.

## Responsive behavior

- Check widths at 375px, 980px, and 1440px.
- Desktop uses the single-viewport two-column composition.
- Both width modes use viewport height only as a minimum. Never fix the document to one viewport or suppress vertical scrolling when content is taller than the viewport.
- At 980px and below, use one full-width column with a 20px inner gutter and allow natural vertical scrolling.
- Keep the stacked hero content-driven rather than viewport-height-driven, with a fixed 32px gap between the copy group and product preview.
- In the stacked mode, decorative overflow may be clipped, but normal-flow content determines the document height and native vertical touch scrolling must reach the complete product preview.
- Do not add additional phone, tablet, or intermediate desktop width breakpoints.
- Keep background brightness consistent between the two modes; do not add a left-side reading mask or mobile-only veil.
- Never hide essential content to force an exact viewport fit.
- Avoid horizontal overflow even when language, zoom level, or system text size changes.

## Accessibility and quality bar

- Normal text contrast is at least 4.5:1.
- All meaningful controls have accessible names and visible focus states.
- Decorative SVGs are hidden from the accessibility tree.
- Do not use emoji as structural icons.
- Interactive feedback must not cause layout jitter.

## Avoid

- Multi-section marketing pages and in-page navigation tabs.
- Heavy glassmorphism, neon cyberpunk styling, dense or high-contrast star fields, and particle canvases.
- Rainbow text, oversized glowing borders, scroll hijacking, and pinned sections.
- Fake metrics, testimonials, or capabilities not present in the product.
