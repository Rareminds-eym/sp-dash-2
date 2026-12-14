import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadCertificateDesigns, loadCertificateTemplates, loadCourseCertificate, loadDefaultCertificates, saveBulkCertificates, saveCourseCertificate, saveDefaultCertificates, setCertificateTemplateStatus, uploadCertificateTemplate } from '../course-certificate-api'

const stub = (response) => vi.stubGlobal('fetch', vi.fn(response))
afterEach(() => vi.unstubAllGlobals())

describe('course certificate API calls', () => {
    it('returns the loaded data', async () => {
        stub(async () => ({ ok: true, json: async () => ({ data: { templates: [] } }) }))
        await expect(loadCourseCertificate('c1')).resolves.toEqual({ templates: [] })
        expect(fetch.mock.calls[0][0]).toBe('/api/courses/c1/certificate')
    })

    it('sends the changed rules', async () => {
        stub(async () => ({ ok: true, json: async () => ({ success: true }) }))
        await saveCourseCertificate('c1', [{ group: 'teacher', templateId: null }])
        const [, options] = fetch.mock.calls[0]
        expect(options.method).toBe('PUT')
        expect(JSON.parse(options.body)).toEqual({ rules: [{ group: 'teacher', templateId: null }] })
    })

    it('loads the designs and saves many courses through the bulk route', async () => {
        stub(async () => ({ ok: true, json: async () => ({ data: { templates: [] } }) }))
        await expect(loadCertificateDesigns()).resolves.toEqual({ templates: [] })
        await saveBulkCertificates(['c1', 'c2'], [{ group: 'teacher', templateId: 'gold' }])
        const [url, options] = fetch.mock.calls[1]
        expect(url).toBe('/api/courses/bulk-certificate')
        expect(options.method).toBe('PUT')
        expect(JSON.parse(options.body)).toEqual({ courseIds: ['c1', 'c2'], rules: [{ group: 'teacher', templateId: 'gold' }] })
    })

    it('loads and saves the default certificates', async () => {
        stub(async () => ({ ok: true, json: async () => ({ data: { defaultRules: {} } }) }))
        await expect(loadDefaultCertificates()).resolves.toEqual({ defaultRules: {} })
        await saveDefaultCertificates([{ group: 'teacher', templateId: null }])
        const [url, options] = fetch.mock.calls[1]
        expect(url).toBe('/api/certificates/defaults')
        expect(options.method).toBe('PUT')
        expect(JSON.parse(options.body)).toEqual({ rules: [{ group: 'teacher', templateId: null }] })
    })

    it('lists, uploads and publishes designs', async () => {
        stub(async () => ({ ok: true, json: async () => ({ data: { templates: [] } }) }))
        await expect(loadCertificateTemplates()).resolves.toEqual({ templates: [] })
        const form = new FormData()
        await uploadCertificateTemplate(form)
        await setCertificateTemplateStatus('d1', 'published')
        expect(fetch.mock.calls[1]).toEqual(['/api/certificates/templates', { method: 'POST', body: form }])
        const [url, options] = fetch.mock.calls[2]
        expect(url).toBe('/api/certificates/templates/d1')
        expect(options.method).toBe('PATCH')
        expect(JSON.parse(options.body)).toEqual({ status: 'published' })
    })

    it("passes on what is wrong with an uploaded design", async () => {
        stub(async () => ({ ok: false, json: async () => ({ error: 'This design cannot be used yet.', problems: ['No script'] }) }))
        await expect(uploadCertificateTemplate(new FormData())).rejects.toMatchObject({ message: 'This design cannot be used yet.', problems: ['No script'] })
    })

    it("passes on the server's own message", async () => {
        stub(async () => ({ ok: false, json: async () => ({ error: 'Course not found' }) }))
        await expect(loadCourseCertificate('c1')).rejects.toThrow('Course not found')
    })

    it.each([
        ['unreachable', async () => { throw new TypeError('Failed to fetch') }],
        ['not replying with JSON', async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token') } })],
    ])('gives a plain message when the server is %s', async (_case, response) => {
        stub(response)
        await expect(saveCourseCertificate('c1', [])).rejects.toThrow('Could not save the certificate. Please try again.')
    })
})
