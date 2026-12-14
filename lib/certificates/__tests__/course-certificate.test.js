import { describe, expect, it } from 'vitest';
import { EVERYONE, fallbackFor, previewHtml } from '../course-certificate';

const defaults = { [EVERYONE]: 'blue', teacher: 'gold' };

describe('what a learner type gets without its own design', () => {
    it.each([
        ['the default for everyone', 'school_learner', {}, defaults, { templateId: 'blue', source: 'default' }],
        ['the default for that type', 'teacher', {}, defaults, { templateId: 'gold', source: 'default' }],
        ['the course design over the type default', 'teacher', { [EVERYONE]: 'green' }, defaults, { templateId: 'green', source: 'course' }],
        ['nothing when no rule exists', 'teacher', {}, {}, { templateId: null, source: 'default' }],
    ])('uses %s', (_name, group, courseRules, defaultRules, expected) => {
        expect(fallbackFor(group, courseRules, defaultRules)).toEqual(expected);
    });

    it('does not count the course design as the default for everyone', () => {
        expect(fallbackFor(EVERYONE, { [EVERYONE]: 'green' }, defaults)).toEqual({ templateId: 'blue', source: 'default' });
    });
});

describe('preview', () => {
    const template = {
        html_template: '<b>{{certificate_type}}</b><i>{{course_name}}</i><img src="{{base_url}}/a.png">{{unknown}}',
        labels: { course: { certificate_type: 'of COMPLETION' }, webinar: { certificate_type: 'of PARTICIPATION' } },
    };
    it('uses the wording of the course type, escapes the course name and keeps unknown placeholders visible', () => {
        expect(previewHtml(template, { name: '<script>x</script>', type: 'webinar' })).toBe(
            '<b>of PARTICIPATION</b><i>&lt;script&gt;x&lt;/script&gt;</i><img src="https://skillpassport.rareminds.in/a.png">{{unknown}}',
        );
    });
});

describe('preview of an uploaded design', () => {
    it('loads uploaded images from this dashboard and other files from SkillPassport', () => {
        const template = { labels: {}, html_template: '<img src="{{base_url}}/api/storage/certificate-design-image?id=1"><img src="{{base_url}}/a.png">' };
        expect(previewHtml(template, { name: 'C', type: 'course' })).toBe(
            '<img src="/api/storage/certificate-design-image?id=1"><img src="https://skillpassport.rareminds.in/a.png">',
        );
    });
});
