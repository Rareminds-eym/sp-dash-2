import { describe, expect, it } from 'vitest';
import { defaultFor, previewHtml } from '../course-certificate';

describe('what a learner type gets without its own design', () => {
    it('uses the default for that type', () => {
        expect(defaultFor('teacher', { teacher: 'gold', school_learner: 'blue' })).toBe('gold');
    });

    it('gives nothing when that type has no default', () => {
        expect(defaultFor('college_learner', { teacher: 'gold' })).toBeNull();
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
