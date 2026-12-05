# Building screens

Cohort has its own small set of components in `frontend/src/components/ui`. Build every screen from them. They already have the look, dark mode, the glass edge on buttons and the accessibility details, so a new screen matches the rest of the app without you writing any CSS.

```tsx
import { Button, Notice, Field, Input } from "../components/ui";
```

`npm run lint` fails if a screen uses one of their class names by hand (`className="btn btn-primary"`). Use the component instead.

## Rules of thumb
- **One main action per screen.** Only that one is `variant="primary"` (lime). Everything else is the default or `quiet`.
- **No boxes around things.** Pages are white. Group things with space and a small heading, not a border or a card.
- **Color only to find things.** Course colors, today's lime circle and red for errors. Don't add colors for decoration.
- **Sentence case** everywhere: "Add a deadline", not "Add A Deadline".
- **Short words.** A button says what happens: "Save", "Upload a syllabus", "Delete all 5". An error says what to do next.
- Colors and sizes are CSS variables in `src/index.css`. Never put a hex color in a component.

## Button
```tsx
<Button variant="primary" onClick={save}>Save</Button>
<Button onClick={cancel}>Cancel</Button>
<Button variant="quiet" size="sm" icon={<IconPlus />}>Add a deadline</Button>
<Button to="/upload" variant="primary" size="lg">Upload a syllabus</Button>
<Button loading={saving}>Save</Button>
```
| Prop | Values |
|---|---|
| `variant` | `primary` (the one main action), `secondary` (default), `quiet` (Cancel, Back), `danger` (deletes, after asking), `danger-text` (a red word that leads to a danger question) |
| `size` | `sm`, `md` (default), `lg` |
| `block` | full width |
| `icon` | drawn before the text |
| `loading` | shows a spinner and can't be pressed again |
| `to` | makes it a link to that page |

For the rare thing that has to look like a button but can't be one (a file input's label, a link to another site), use `className={buttonClass({ variant: "primary" })}`.

## IconButton
A button that's only an icon. `label` is required: it's what a screen reader says.
```tsx
<IconButton label="Close" onClick={close}><IconX size={16} /></IconButton>
<IconButton label="Change the card's look" variant="raised"><IconShuffle /></IconButton>
```

## Notice
A message in a tinted box.
```tsx
<Notice tone="error" role="alert">Couldn't save. Check your connection and try again.</Notice>
<Notice tone="info" action={<Button size="sm" to="/wrapped">See it</Button>} onClose={dismiss}>
  Your wrapped is ready.
</Notice>
```
`tone` is `error`, `info` or `warn`. `floating` pins it to the bottom of the screen. `onClose` adds an ×.

## EmptyState and StateRow
What a screen shows when there's nothing yet, or it couldn't load.
```tsx
<EmptyState
  icon={<IconUpload size={24} />}
  title="Add your first syllabus"
  text="Every due date in it lands here."
  actions={<Button to="/upload" variant="primary" size="lg">Upload a syllabus</Button>}
/>
<StateRow icon={<IconCheck size={16} />} title="Nothing due" />
```
`tone="error"` on EmptyState tints the icon red.

## Field, Input, Textarea
A labelled box. The label, the box and the error are wired together for you.
```tsx
<Field label="Email" error={emailError} hint="Your @ualberta.ca address">
  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
</Field>
<Field label="About you">
  <Textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
</Field>
```
`FieldError` is the red line on its own, for an error that isn't under one box.

## Segmented
Two to four choices where exactly one is picked.
```tsx
<Segmented
  label="Calendar view"
  value={view}
  onChange={setView}
  options={[{ value: "list", label: "List" }, { value: "month", label: "Month" }]}
/>
```

## Switch
On or off, taking effect at once.
```tsx
<label className="set-row">
  Due today
  <Switch checked={dueToday} onChange={setDueToday} />
</label>
```

## Sheet, MenuList, MenuItem
A small popup for a menu or a short question. It slides up from the bottom on phones.
```tsx
<Sheet title="Priya" onClose={close}>
  <MenuList>
    <MenuItem icon={<IconUser size={20} />} onClick={openProfile}>View profile</MenuItem>
    <MenuItem icon={<IconFlag size={20} />} danger onClick={report}>Report</MenuItem>
  </MenuList>
</Sheet>
```

## PageHeader
The top of a page: the title, an optional line under it, and anything on the right.
```tsx
<PageHeader title="Study buddy" />
<PageHeader title="Manage account" sub={email} />
```

## Skeleton
The grey shape of a screen while it loads, so nothing jumps when it arrives.
```tsx
<Skeleton>
  <SkeletonBar width={72} height={10} />
  <SkeletonRow>
    <SkeletonCircle size={24} />
    <SkeletonLines>
      <SkeletonBar width="60%" />
    </SkeletonLines>
  </SkeletonRow>
</Skeleton>
```

## Smaller pieces
- `<Avatar name="Priya" seed={userId} size="lg" />`: a study buddy's first letter in their color.
- `<Dot color={courseColors[course]} />`: a course's color next to its name.
- `<Spinner />`: a spinning ring, for a busy area that isn't a button.
- `toast("Assignment 8 done", { label: "Undo", run: undo })` from `lib/toast.ts`: a short message at the top with one action.

## Everything else: the shadcn components
The rest of `src/components/ui` is every [shadcn/ui](https://ui.shadcn.com/docs/components) component, restyled to look like Cohort: Accordion, Alert dialog, Aspect ratio, Attachment, Badge, Breadcrumb, Bubble, Button group, Calendar, Card, Carousel, Chart, Checkbox, Collapsible, Combobox, Command, Context menu, Dialog, Drawer, Dropdown menu, Form, Hover card, Input group, Input OTP, Item, Kbd, Label, Marker, Menubar, Message, Message scroller, Native select, Navigation menu, Pagination, Popover, Progress, Radio group, Resizable, Scroll area, Select, Separator, Side sheet, Sidebar, Slider, Table, Tabs, Toggle, Toggle group and Tooltip.

They keep shadcn's names and props, so shadcn's docs and examples work as written. The differences:
- Import them from `../components/ui` like the rest, not `@/components/ui/...`.
- shadcn's Sheet is called `SideSheet` here, because `Sheet` is Cohort's own popup.
- Where Cohort already had its own version, use that instead of shadcn's: `Button` (variants `primary`, `secondary`, `quiet`, `danger`, not `default`, `outline`, `ghost`, `destructive`), `IconButton` for icon-only buttons, `Input`/`Textarea`/`Field`, `Switch`, `Skeleton`, `Avatar`, `Spinner`, `Notice` for Alert, `EmptyState` for Empty and `toast()` for Sonner.
- `AlertDialogAction` and `AlertDialogCancel` take Cohort's button variants too.
- Don't run `npx shadcn add`: its `button.tsx` would overwrite Cohort's `Button.tsx` on a Mac. Copy a new component by hand and restyle it with the colors in `src/index.css` (`bg-primary` is the lime, `bg-subtle` the soft grey fill, `text-ink-2` quieter text).

## Adding a component
If you need something the kit doesn't have, and you'll use it in more than one place, add it to `src/components/ui`:
1. Put its styles in `src/index.css`, using the existing color and size variables. Dark mode is chosen in the account menu (`lib/theme.ts` sets `<html data-theme="dark">`), so a dark-only rule starts with `:where(:root[data-theme="dark"])`, never `@media (prefers-color-scheme: dark)`.
2. Write the component so the people using it pick from a few named props (`variant`, `size`), not class names.
3. Start the file with a comment that shows how to use it, export it from `ui/index.ts`, and add it to this page.
4. Add its class names to `KIT_CLASSES` in `frontend/eslint.config.js`, so nobody writes them by hand.
