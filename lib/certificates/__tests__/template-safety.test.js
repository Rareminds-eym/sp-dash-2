import { describe, expect, it } from 'vitest';
import { previewHtml } from '../course-certificate';
import { backgroundSize, DESIGN_INSTRUCTIONS, designImageIds, designImageUrl, imageFiles, linkedImageProblem, linkImages, PLACEHOLDER_HELP, sizeProblem, templateProblems } from '../template-safety';

const ID = '7f3a9c1e-2b4d-4c6e-8f00-123456789abc';
const page = (body, head = '') => `<!DOCTYPE html><html><head><meta charset="utf-8">${head}</head><body><div class="background">${body}</div></body></html>`;

describe('certificate design safety check', () => {
    it('accepts a plain design with styles, Google Fonts, placeholders and saved or embedded images', () => {
        const html = page(
            `<h1 style="color:#123">{{learner_name}}</h1><p>{{course_name}} · {{completion_date}}</p>
             <img src="${designImageUrl(ID)}" alt="logo"><img src="data:image/png;base64,AAAA">`,
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><style>.background{width:100%}</style>',
        );
        expect(templateProblems(html)).toEqual([]);
    });

    it.each([
        ['a script', page('<script>alert(1)</script>'), 'The <script> tag is not allowed.'],
        ['an event handler', page('<img src="data:image/png;base64,A" onerror="alert(1)">'), 'The onerror attribute is not allowed.'],
        ['a link to another site', page('<a href="https://evil.test">x</a>'), 'The <a> tag is not allowed.'],
        ['a stylesheet from another site', page('', '<link rel="stylesheet" href="https://evil.test/a.css">'), 'Links may only load Google Fonts stylesheets.'],
        ['an image from another site', page('<img src="https://evil.test/a.png">'), 'The image "https://evil.test/a.png" was not uploaded. Add a file with this name.'],
        ['src on a tag other than img', page('<div src="data:image/png;base64,A"></div>'), 'Only <img> may have a src (found on <div>).'],
        ['CSS that loads a file', page('', '<style>body{background:url(https://evil.test)}</style>'), expect.stringContaining('Styles must not load files')],
        ['an escaped CSS url', page('<p style="background:u\\72l(x)">x</p>'), expect.stringContaining('Styles must not load files')],
        ['a placeholder inside CSS', page('<p style="color:{{learner_name}}">x</p>'), expect.stringContaining('Styles must not load files')],
        ['an unknown placeholder', page('{{student}}'), expect.stringContaining('{{student}} is not a known placeholder')],
        ['a placeholder with spaces', page('{{ learner_name }}'), expect.stringContaining('{{ learner_name }} is not a known placeholder')],
        ['a comment hiding a tag', page('<!-- <img src=x onerror=alert(1)> -->'), 'Comments must not contain < or >.'],
        ['a CDATA section hiding a tag', page('<![CDATA[<img src=x onerror=alert(1)>]]>'), 'Comments must not contain < or >.'],
        // A course named "x onload=alert(1)" would otherwise add an onload attribute once filled in.
        ['a placeholder in an attribute without quotes', page('<p class={{course_name}}>x</p>'), 'Put quotes around class="..." when it uses a {{placeholder}}.'],
        ['a placeholder in a Google Fonts link', page('', '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family={{learner_name}}">'), 'Google Fonts links must not use {{placeholders}}.'],
        ['a placeholder in an image address', page(`<img src="${designImageUrl(ID)}&n={{learner_name}}">`), 'Image addresses may use only {{base_url}}, at the start.'],
        ['an image address without quotes', page(`<img src=${designImageUrl(ID)}>`), 'Put quotes around src="..." when it uses a {{placeholder}}.'],
    ])('refuses %s', (_name, html, problem) => {
        expect(templateProblems(html)).toContainEqual(problem);
    });

    it('accepts placeholders inside quoted attributes', () => {
        expect(templateProblems(page(`<img src='${designImageUrl(ID)}' alt="{{course_name}}"><p class="{{learner_id}}">x</p>`))).toEqual([]);
    });

    it('needs the background element and a non-empty file', () => {
        expect(templateProblems('<p>hello</p>')).toEqual([expect.stringContaining('class="background"')]);
        expect(templateProblems('  ')).toEqual(['The HTML file is empty.']);
    });

    it('refuses a design over the 200,000 character database limit', () => {
        expect(templateProblems(page('x'.repeat(200000)))).toContainEqual(expect.stringContaining('too large'));
    });

    it('accepts the wording placeholders a seeded design has for both courses and webinars', () => {
        const html = page('{{certificate_type}}');
        expect(templateProblems(html, { course: { certificate_type: 'A' }, webinar: { certificate_type: 'B' } })).toEqual([]);
        // Without the webinar wording, webinar certificates would fail.
        expect(templateProblems(html, { course: { certificate_type: 'A' } })).toHaveLength(1);
    });
});

describe('design images', () => {
    const html = page('<img src="logo.png"><img src=\'images/seal.webp\'><img src="logo.png"><img src="data:image/png;base64,A">');

    it('lists the image files the design needs, by file name', () => {
        expect(imageFiles(html)).toEqual(['logo.png', 'seal.webp']);
    });

    it('points every use of an image at its saved copy and leaves missing ones for the check to report', () => {
        const linked = linkImages(html, new Map([['logo.png', ID]]));
        expect(linked.split(`src="${designImageUrl(ID)}"`)).toHaveLength(3);
        expect(templateProblems(linked)).toEqual(['The image "images/seal.webp" was not uploaded. Add a file with this name.']);
        expect(templateProblems(linkImages(html, new Map([['logo.png', ID], ['seal.webp', ID]])))).toEqual([]);
    });

    it.each([
        ['without quotes', '<img src=logo.png>'],
        ['in capitals', '<img SRC="logo.png">'],
        ['with spaces around =', '<img alt="x" src = \'logo.png\'>'],
    ])('links an uploaded image written %s, in quotes', (_name, img) => {
        const linked = linkImages(page(img), new Map([['logo.png', ID]]));
        expect(linked).toContain(`"${designImageUrl(ID)}"`);
        expect(templateProblems(linked)).toEqual([]);
    });

    it('leaves a different file whose name only starts the same', () => {
        const linked = linkImages(page('<img src="logo.png.bak"><img src=logo.pngx>'), new Map([['logo.png', ID]]));
        expect(designImageIds(linked)).toEqual([]);
    });

    it('finds the saved images a design uses, so they can be deleted with it', () => {
        const linked = linkImages(html, new Map([['logo.png', ID], ['seal.webp', ID.replace('7f', '8f')]]));
        expect(designImageIds(linked)).toEqual([ID, ID.replace('7f', '8f')]);
    });

    it('never counts an image id named outside an <img src> the server wrote, so deleting a design spares other designs', () => {
        const other = ID.replace('7f', '9f');
        expect(designImageIds(page(`<p>certificate-design-image?id=${other}</p><img src="x.png" alt="certificate-design-image?id=${other}">`))).toEqual([]);
        expect(designImageIds(page(`<img src="https://evil.test/api/storage/certificate-design-image?id=${other}">`))).toEqual([]);
    });

    it.each([
        ['as an image address', `<img src="${designImageUrl(ID)}">`],
        ['without the /api/storage/ part, in text', `<p>certificate-design-image?id=${ID}</p>`],
        ['in another attribute', `<img src="logo.png" alt="certificate-design-image?id=${ID}">`],
        ['with HTML codes in the address', `<img src="{{base_url}}&#47;api&#47;storage&#47;certificate&#45;design-image?id=${ID}">`],
    ])("refuses an upload that names another design's saved image %s", (_name, body) => {
        expect(linkedImageProblem(page(body))).toContain('Use the image file names');
    });

    it('accepts an upload that names its images by file name', () => {
        expect(linkedImageProblem(html)).toBeNull();
    });
});

describe('certificate design size', () => {
    const css = (style, attributes = '') => `<html><head><style>${style}</style></head><body><div class="page background" ${attributes}><p>x</p></div></body></html>`;
    const SIZE = { width: 1200, height: 800 };

    it.each([
        ['a style block', css('.background { width: 1200px; height: 800px }')],
        ['the style attribute', css('', 'style="width:1200px;height:800px"')],
        ['a longer selector and a list', css('h1, body > div.page.background { width: 1200px; height: 800px !important }')],
        ['separate rules, with comments', css('/* .background{width:1px} */ .background{width:1200px} .background{height:/* tall */800PX}')],
        ['the same size twice', css('.background{width:1200px;height:800px}', 'style="width:1200px"')],
        ['rules for other elements', css('.background{width:1200px;height:800px} .background p{width:9px} .background-image{height:9px} .background::before{width:9px} .background:after{width:9px} p:not(.background){width:9px}')],
        ['print rules and other size properties', css('.background{width:1200px;height:800px;max-width:100%;border-width:4px} @media print{.background{width:297mm;height:210mm}}')],
    ])('reads the size from %s', (_name, html) => {
        expect(backgroundSize(html)).toEqual(SIZE);
    });

    it.each([
        ['a percentage', css('.background{width:100%;height:800px}')],
        ['calc()', css('.background{width:calc(1200px - 2px);height:800px}')],
        ['decimals', css('.background{width:1200.5px;height:800px}')],
        ['no height', css('.background{width:1200px}')],
        ['two different widths', css('.background{width:1200px;height:800px} @media (max-width:600px){.background{width:600px}}')],
        ['broken CSS', css('.background{width:1200px;height:800px')],
        ['no background element', '<style>p{width:1200px;height:800px}</style>'],
    ])('does not guess from %s', (_name, html) => {
        expect(backgroundSize(html)).toBeNull();
    });

    it('says what to do when the size does not match or cannot be read', () => {
        const html = css('.background{width:1200px;height:800px}');
        expect(sizeProblem(html, 1200, 800)).toBeNull();
        expect(sizeProblem(html, 1123, 794)).toBe('This design is 1200 × 800 px, so the width and height must be the same. To make the certificate a different size, choose a changed HTML file.');
        expect(sizeProblem(css(''), 1200, 800)).toContain('needs one fixed width and height in px');
    });
});

describe('placeholder help', () => {
    it('explains every placeholder, tells the two dates apart and puts all of it in the instructions', () => {
        for (const [name, help] of Object.entries(PLACEHOLDER_HELP)) {
            expect(templateProblems(page(`{{${name}}}`))).toEqual([]);
            expect(DESIGN_INSTRUCTIONS).toContain(`{{${name}}} - ${help}`);
        }
        expect(PLACEHOLDER_HELP.issue_date).toContain('day the certificate is created');
        expect(PLACEHOLDER_HELP.completion_date).toContain('Only for webinars');
    });

    it('previews every placeholder, with a different sample for each date', () => {
        const names = Object.keys(PLACEHOLDER_HELP);
        const shown = previewHtml({ html_template: names.map((name) => `{{${name}}}`).join('|') }, { name: 'Course', type: 'course' }).split('|');
        expect(shown.join()).not.toContain('{{');
        expect(shown[names.indexOf('completion_date')]).not.toBe(shown[names.indexOf('issue_date')]);
    });
});
