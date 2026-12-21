import { Parser } from 'htmlparser2'
import postcss from 'postcss'
import { DESIGN_IMAGE_PATH } from './course-certificate'

// The rules SkillPassport applies every time it renders a design
// (skillpassport: src/features/certificate-generation/lib/renderCertificateTemplate.ts).
// Keep the two in step: a design that breaks one of them gives learners no certificate.
const ALLOWED_TAGS = new Set(('html head body title meta link style div section header main footer '
    + 'p span strong em b i br h1 h2 h3 h4 h5 h6 img').split(' '))
const ALLOWED_ATTRIBUTES = new Set('class id style lang charset name content alt width height rel aria-hidden'.split(' '))
const FONT_STYLESHEET = /^https:\/\/fonts\.googleapis\.com\//
const IMAGE_SOURCE = /^(\{\{base_url\}\}\/|data:image\/(png|jpeg|webp|svg\+xml)[;,])/
const UNSAFE_CSS = /@import|url\s*\(|image(-set)?\s*\(|src\s*\(|\\|\{\{/i
// What each value a designer may use is filled with
// (skillpassport: src/features/certificate-generation/api/certificateService.ts).
export const PLACEHOLDER_HELP = {
    learner_name: "The learner's name, e.g. Asha Rao",
    learner_name_upper: "The learner's name in capitals, e.g. ASHA RAO",
    learner_id: "The learner's ID",
    course_name: 'The name of the course or webinar',
    issue_date: 'The day the certificate is created. Use it for "Date of issue" or "Issued on".',
    // On a course certificate SkillPassport fills in the issue date here.
    completion_date: 'Only for webinars: the day the webinar was completed.',
    credential_id: "The certificate's own unique ID",
    college_name: "The learner's college or institution",
}
// The values SkillPassport fills in, besides a design's labels.
export const PLACEHOLDERS = ['base_url', ...Object.keys(PLACEHOLDER_HELP)]
// The html_template CHECK on certificate_templates.
export const MAX_TEMPLATE_LENGTH = 200000

/** The rules above as instructions to paste into an AI tool or send to a designer. */
export const DESIGN_INSTRUCTIONS = `Create a certificate as one HTML file that follows these rules:

- Put the whole certificate in one element with class="background". In the CSS, give it one fixed width and height in px, e.g. width: 1123px; height: 794px.
- Use only these tags: ${[...ALLOWED_TAGS].join(', ')}. No scripts.
- Use only these attributes: ${[...ALLOWED_ATTRIBUTES].join(', ')}; src on <img>; and href on <link> for Google Fonts stylesheets.
- Add every picture, including the background, as an <img> with only its file name, e.g. <img src="logo.png">.
- In CSS, do not use url(), @import, image-set(), backslashes or placeholders.
- Do not use < or > inside HTML comments. Keep the file under ${MAX_TEMPLATE_LENGTH.toLocaleString('en-US')} characters.
- Where a learner's details go, write these placeholders exactly as shown. Do not invent others, and do not type a real name or date instead:
${Object.entries(PLACEHOLDER_HELP).map(([name, help]) => `  {{${name}}} - ${help}`).join('\n')}
`

const UNSAFE_CSS_PROBLEM = 'Styles must not load files or use url(), @import, image-set(), backslashes or {{placeholders}}. '
    + 'Put background pictures in an <img> instead.'
const short = (text) => (text.length > 60 ? `${text.slice(0, 57)}...` : text)

/** Reads the design the way a browser would, without running or loading anything. */
function parse(html, { onTag = () => {}, onAttribute = () => {}, onElement = () => {}, onStyle = () => {}, onOther = () => {} }) {
    let tag = ''
    let style = null
    const parser = new Parser({
        onopentagname(name) { tag = name; onTag(name) },
        onattribute(name, value, quote) { onAttribute(tag, name, value, quote) },
        onopentag(name, attributes) { onElement(attributes); if (name === 'style') style = '' },
        ontext(text) { if (style !== null) style += text },
        onclosetag(name) { if (name === 'style' && style !== null) { onStyle(style); style = null } },
        // Like a browser, this parser reads <!...> and <?...> (except the doctype) as comments. Browsers and this parser
        // can end odd comments in different places, so a comment must stay plain text.
        oncomment(text) { if (/[<>]/.test(text)) onOther('Comments must not contain < or >.') },
    }, { decodeEntities: true })
    parser.end(html)
}

/** Wording a design fills in per course type. SkillPassport renders courses and webinars, so a label must exist for both. */
const labelNames = (labels = {}) => Object.keys(labels.course ?? {}).filter((name) => name in (labels.webinar ?? {}))

/**
 * Everything that would stop SkillPassport from showing the design, in words an admin can act on.
 * An empty list means the design is fine. Uploaded designs have no labels; seeded ones do.
 */
export function templateProblems(html, labels) {
    if (!html.trim()) return ['The HTML file is empty.']
    const known = [...PLACEHOLDERS, ...labelNames(labels)]
    const problems = new Set()
    let hasBackground = false

    parse(html, {
        onTag: (tag) => { if (!ALLOWED_TAGS.has(tag)) problems.add(`The <${tag}> tag is not allowed.`) },
        onAttribute: (tag, name, value, quote) => {
            // SkillPassport escapes quotes in filled-in values but not spaces or "=", so a value without quotes
            // could add attributes such as onload. Addresses must not carry learner details to other sites.
            if (value.includes('{{')) {
                if (!quote) problems.add(`Put quotes around ${name}="..." when it uses a {{placeholder}}.`)
                if (name === 'href') problems.add('Google Fonts links must not use {{placeholders}}.')
                if (name === 'src' && value.replace(/^\{\{base_url\}\}\//, '').includes('{{')) {
                    problems.add('Image addresses may use only {{base_url}}, at the start.')
                }
            }
            if (name === 'src') {
                if (tag !== 'img') problems.add(`Only <img> may have a src (found on <${tag}>).`)
                else if (!IMAGE_SOURCE.test(value)) problems.add(`The image "${short(value)}" was not uploaded. Add a file with this name.`)
            } else if (name === 'href') {
                if (tag !== 'link' || !FONT_STYLESHEET.test(value)) problems.add('Links may only load Google Fonts stylesheets.')
            } else if (name === 'http-equiv') {
                if (value !== 'X-UA-Compatible') problems.add('Only http-equiv="X-UA-Compatible" is allowed.')
            } else if (name === 'style') {
                if (UNSAFE_CSS.test(value)) problems.add(UNSAFE_CSS_PROBLEM)
            } else if (!ALLOWED_ATTRIBUTES.has(name)) {
                problems.add(`The ${name} attribute is not allowed.`)
            }
            if (name === 'class' && value.split(/\s+/).includes('background')) hasBackground = true
        },
        onStyle: (css) => { if (UNSAFE_CSS.test(css)) problems.add(UNSAFE_CSS_PROBLEM) },
        onOther: (problem) => problems.add(problem),
    })

    if (!hasBackground) problems.add('The design needs an element with class="background": that element becomes the certificate.')
    for (const [, name] of html.matchAll(/\{\{([^{}]*)\}\}/g)) {
        if (!known.includes(name)) problems.add(`{{${short(name)}}} is not a known placeholder. Use one of: ${PLACEHOLDERS.map((known) => `{{${known}}}`).join(', ')}.`)
    }
    if (html.length > MAX_TEMPLATE_LENGTH) {
        problems.add(`The design is too large (${html.length.toLocaleString('en-US')} characters, the limit is 200,000). Remove embedded images or unused code.`)
    }
    return [...problems]
}

const isBackground = (attributes) => (attributes.class ?? '').split(/\s+/).includes('background')

/** Whether a CSS selector ends at the .background element itself, not at something inside it or its ::before. */
function selectsBackground(selector) {
    const target = selector.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\([^()]*\)/g, '').trim().split(/[\s>+~]+/).pop()
    return /\.background(?![\w-])/.test(target) && !/::|:(before|after)\b/i.test(target)
}

/**
 * The fixed size the design's own CSS gives its .background element, or null when that is not one clear size in px.
 * It never guesses: percentages, calc(), a missing side and rules that disagree all give null.
 */
export function backgroundSize(html) {
    const found = { width: new Set(), height: new Set() }
    const read = (container) => container.each((node) => {
        const side = node.type === 'decl' && node.prop.toLowerCase()
        if (side === 'width' || side === 'height') found[side].add(/^(\d+)px$/i.exec(node.value.trim())?.[1] ?? null)
    })
    try {
        parse(html, {
            onElement: (attributes) => { if (isBackground(attributes) && attributes.style) read(postcss.parse(attributes.style)) },
            onStyle: (css) => postcss.parse(css).walkRules((rule) => {
                for (let parent = rule.parent; parent; parent = parent.parent) {
                    if (parent.type === 'atrule' && parent.name === 'media' && parent.params.trim().toLowerCase() === 'print') return
                }
                if (rule.selectors.some(selectsBackground)) read(rule)
            }),
        })
    } catch {
        return null // CSS that cannot be read
    }
    const [width, height] = [found.width, found.height].map((sizes) => (sizes.size === 1 ? Number([...sizes][0]) : 0))
    return width && height ? { width, height } : null
}

/** Why the design cannot have this size, or null when it matches: SkillPassport would stretch or crop it otherwise. */
export function sizeProblem(html, width, height) {
    const size = backgroundSize(html)
    if (!size) {
        return 'The .background element needs one fixed width and height in px, e.g. width: 1123px; height: 794px. '
            + 'Correct the HTML and choose the file again.'
    }
    if (size.width === width && size.height === height) return null
    return `This design is ${size.width} × ${size.height} px, so the width and height must be the same. `
        + 'To make the certificate a different size, choose a changed HTML file.'
}

/** The address SkillPassport serves a saved design image from. {{base_url}} becomes SkillPassport's own address. */
export const designImageUrl = (id) => `{{base_url}}${DESIGN_IMAGE_PATH}?id=${id}`

const fileName = (src) => src.split(/[\\/]/).pop()

/** The image files the design needs: every <img src> that is not already a SkillPassport address or an embedded image. */
export function imageFiles(html) {
    const names = new Set()
    parse(html, {
        onAttribute: (tag, name, value) => {
            if (tag === 'img' && name === 'src' && !IMAGE_SOURCE.test(value)) names.add(fileName(value))
        },
    })
    return [...names]
}

/**
 * Points every <img src="logo.png"> (or "images/logo.png") at its saved image.
 * idsByName maps a file name to its image id. Sources with no matching file stay as they are, so templateProblems reports them.
 */
export function linkImages(html, idsByName) {
    const sources = new Set()
    parse(html, { onAttribute: (tag, name, value) => { if (tag === 'img' && name === 'src') sources.add(value) } })
    let linked = html
    for (const src of sources) {
        const id = !IMAGE_SOURCE.test(src) && idsByName.get(fileName(src))
        if (!id) continue
        // Every way HTML may write it (SRC=, spaces around =, no quotes), always given back in quotes,
        // which a {{base_url}} address needs.
        const value = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const attribute = new RegExp(String.raw`(\s[sS][rR][cC]\s*=\s*)(?:"${value}"|'${value}'|${value}(?=[\s>]))`, 'g')
        linked = linked.replace(attribute, (_match, start) => `${start}"${designImageUrl(id)}"`)
    }
    return linked
}

// Exactly what linkImages writes: {{base_url}}/api/storage/certificate-design-image?id=<uuid>
const SAVED_IMAGE = new RegExp(String.raw`^\{\{base_url\}\}${DESIGN_IMAGE_PATH}\?id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`)

/**
 * The ids of the saved images a design uses, so they can be removed with it.
 * Only <img src> values in the exact form linkImages writes count: text or other attributes naming an id never do.
 */
export function designImageIds(html) {
    const ids = new Set()
    parse(html, {
        onAttribute: (tag, name, value) => {
            const saved = tag === 'img' && name === 'src' && SAVED_IMAGE.exec(value)
            if (saved) ids.add(saved[1])
        },
    })
    return [...ids]
}

const SAVED_IMAGE_NAME = /certificate-design-image/i

/**
 * An upload names its images by file name and gets its own copies, so each saved image belongs to one design
 * and deleting that design can safely remove its images. So an upload must not name a saved image anywhere,
 * written plainly or with HTML codes such as &#47;.
 */
export function linkedImageProblem(html) {
    let linked = SAVED_IMAGE_NAME.test(html)
    parse(html, { onAttribute: (_tag, _name, value) => { if (SAVED_IMAGE_NAME.test(value)) linked = true } })
    return linked
        ? 'Use the image file names in the HTML (e.g. src="logo.png"), not addresses of images saved for another design.'
        : null
}
