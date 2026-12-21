import { describe, expect, it } from 'vitest';
import { designImageIds, designImageUrl, imageFiles, linkedImageProblem, linkImages, templateProblems } from '../template-safety';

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
