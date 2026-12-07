---
version: 1
slug: "web-src-pages-landing-tsx"
primary_target: "web/src/pages/Landing.tsx"
related_targets: ["web/src/pages/Site.tsx"]
---

# Páginas públicas: página inicial do Navid e site da clínica

Scope: `web/src/pages/Landing.tsx` (route `/`) and `web/src/pages/Site.tsx` (route `/c/<clínica>`, the clinic's own site). Mode: Persuade. The app's inside (Operate) keeps its own world and is out of scope.

- **Landing visitor:** the owner or partner of an occupational health clinic, comparing systems. Action: create the clinic's account (free during the test phase).
- **Clinic site visitor:** someone in HR or management of a company that needs occupational exams, PCMSO, PGR and eSocial. Action: ask for a proposal (WhatsApp, else e-mail); the secondary door is the company portal.
- **Proof on hand:** real screens of the system, the rules it applies (NR-7, NR-1, eSocial, LGPD), a pilot clinic testing (unnamed). No customers, numbers or testimonials: none may be invented.
- **Images:** free stock photographs (Pexels licence), each recorded in `web/public/fotos/CREDITOS.md`, to be replaced by the clinic's own. On the clinic site, the clinic's own cover and photos win over the stock ones.
- **Constraints:** the clinic site keeps every option of the "Meu site" wizard (style, letters, cover layout, logo, own colours) and the medical-publicity line (technical director with CRM). Portuguese (Brazil).
- **Unresolved:** real photographs from the pilot clinic; a named reference customer.

## Direction contract

THESIS: The exam room is the page. One real photograph of care holds the first screen, and the system's own records (the ASO marked "Apto", the day's queue, the exam about to expire) sit on it as paper cards would sit on the doctor's desk. It refuses the cut-out doctor on a gradient with a row of icon cards.

OWN-WORLD: Committed colour. A deep petrol field owns whole panels (hero, proof band, close); the ground between them is a cool clinic white; one amber signal, the hard hat's, marks the single thing to press. Large panels with 28 to 32 px corners like the room's windows; pill buttons; photographs untinted and uncropped by masks; cards are real interface fragments, never icon tiles. Display in Bricolage Grotesque, text in IBM Plex Sans (the face of the screens shown). On the clinic site the field and accent are the clinic's own colours.

STORY: The visitor sees care happening and the record it produces, understands the path from the HR's request to the signed ASO, believes the rules are applied because the records show them, and presses the one lit button.

FIRST VIEWPORT: Light nav bar. Under it one petrol panel nearly the viewport wide: the photograph fills its right two thirds edge to edge, the field covers the left and fades over the photo. Left: headline at about 64 px in three short lines, one sentence of support, the amber primary action with a quiet second link, the offer line. On the photo: three record cards at different depths, the ASO "Apto" largest. The five-step track of the exam runs along the panel's lower edge.

FORM: Photographic room with records on the desk; candidate 1 of 7 on the ordered list, chosen by the owner as the pick; seed:ab4c6bc2bdff4747. Signature interaction: the track advances through the five steps and the lit record card follows it; a visitor can press any step. Motion grammar: records settle once on load, then only the track moves; reduced motion shows the final state.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
