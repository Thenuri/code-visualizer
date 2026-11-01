# Code City 3D Visualizer

> Your code as a living 3D city of companies. Every class is a company, every method is a department, and the buildings themselves act out object-oriented programming.

![Code City 3D Visualizer](media/extention.png)

---

## The story

Code City tells one story: **your code is a city of companies**. Every shape on screen belongs to that story, so you can read the city without memorising a list of symbols.

| In your code | In the city |
|---|---|
| Class | A **company**: one building |
| Method | A **department**: one floor |
| Property | **Equipment**: small cubes around the base |
| Constructor | The **opening-day setup crew**: the floor with the magenta cube |
| Public / protected / private | **Big clear windows** / **frosted glass** / **no windows** (staff only) |
| Inheritance | **Head office and branches**: same platform, same roof style |
| Inherited method | A **see-through ghost floor** at the bottom of the branch, labelled with where it came from |
| Override | A **renovated department**: a glowing teal frame |
| Abstract class | A **franchise template** in scaffolding, never opened |
| Abstract method | An **empty, see-through floor** that every branch must build |
| Interface | A **licence**: a plaque on a pedestal, with a matching plaque by each holder's front door |
| Composition | An **annex** joined by a walkway: the company *owns* one |
| Creating objects (`new X()` / `X()`) | A **factory chimney** with rising smoke |

Taller building = more departments. Wider building = more equipment.

---

## Features

- **Story tour.** Press **▶ Story tour** for a guided walk through *your own* code. The camera flies to each example while a short card explains it. Chapters are generated from your project: you only see the concepts your code uses, illustrated with your own class and method names. The tour ends with a **Who's who** of every class and its role.
- **Lessons on click.** Hover anything for a one-line explanation; click it for a clean panel explaining the concept, the story behind it and the code. Click a relationship (walkway, chimney, ridge) to learn about that link.
- **Double-click a building** to frame the whole company and see all its departments, equipment and licences.
- **Ctrl/Cmd + click** jumps straight to that code in the editor.
- **Filter OOP concepts.** Show or hide classes, interfaces, inheritance, composition, polymorphism and more.
- **Night and day modes.** At night public windows glow warm, frosted ones glow faintly and private floors stay dark.
- **Minimap and overview.** Find your way around big projects, then jump back with **Overview**.
- **Whole workspace.** All supported files in the workspace are combined into one city.
- **Live refresh.** The city rebuilds every time you save.

---

## Supported Languages

| Language | File Extension |
|----------|---------------|
| Python   | `.py`         |
| PHP      | `.php`        |
| C#       | `.cs`         |

Python has no `interface` keyword, so Code City treats a `Protocol`, or an abstract class whose methods are *all* abstract, as an interface (a licence).

---

## Installation

### From the Marketplace
Search for **"Code City 3D Visualizer"** in the VS Code Extensions panel and click **Install**.

### From a `.vsix` file
1. Download the latest `.vsix` from the [Releases](https://github.com/Thenuri/code-visualizer/releases) page.
2. Open the Extensions panel (`Ctrl+Shift+X`).
3. Click the `···` menu → **Install from VSIX…**
4. Select the downloaded file.

---

## How to Use

1. Open any `.py`, `.php`, or `.cs` file in VS Code.
2. Press `Ctrl+Shift+V` (Mac: `Cmd+Shift+V`), or click the city icon in the editor title bar.
3. The 3D city loads in a side panel. Press **▶ Story tour** to get a guided introduction.
4. Save your file at any time to refresh the city.

### Keyboard Shortcut

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+V` / `Cmd+Shift+V` | Open 3D Code City |

### Command Palette

Open the Command Palette (`Ctrl+Shift+P`) and search:

| Command | Description |
|---------|-------------|
| `Code City: Open 3D Code City` | Open the visualization panel |
| `Code City: Refresh 3D Code City` | Manually refresh the city |

---

## Controls

| Input | Action |
|-------|--------|
| Left drag | Orbit / rotate the city |
| Scroll wheel | Zoom in and out |
| Right drag | Pan across the city |
| Hover | Short explanation |
| Click | Full lesson panel |
| Double-click a building | Frame the whole company |
| `Ctrl/Cmd` + click | Open the code in the editor |
| `←` / `→`, `Esc` | Next / previous tour chapter, close the tour |

---

## Development

```bash
npm install
npm run build        # bundle src/ → dist/webview.js
```

Then open this folder in VS Code and press `F5` to launch an Extension Development Host with the extension loaded. Use `npm run watch` to rebuild on every change.

---

## Requirements

- VS Code `1.80.0` or later
- No additional dependencies: everything is bundled.

---

## Known Issues

- Very large projects with hundreds of classes may take a few seconds to build the city.
- A flowchart view is used as a fallback for files with no detectable class structure.

---

## Release Notes

### 1.0.3
- **Story-driven city:** windows show access, abstract classes stand in scaffolding, interfaces are licence plaques, inherited methods are ghost floors and overrides get a teal renovation frame.
- **Story tour** generated from your own code, including multi-level inheritance and a "Who's who" of every class.
- Cleaner click panels, hover explanations, double-click to frame a company, minimap and overview button.
- Night and day modes with bloom lighting, a build-up animation and chimney smoke.
- Python interfaces (`Protocol` / fully abstract classes) are now detected.
- Removed the old marker symbols (spheres, pyramids, strips, arrows) in favour of the story visuals, and shrank the legend to match.
- Smoother rendering from a distance (no more window shimmer).

### 1.0.2
- Stability improvements and parser fixes.

### 1.0.1
- Added symbol input support.

### 1.0.0
- Initial release with Python, PHP, and C# support.

---

## License

[MIT](LICENSE)
