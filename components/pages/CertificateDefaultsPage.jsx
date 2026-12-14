'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Award, Eye, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/page-loader'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { EVERYONE, LEARNER_GROUPS } from '@/lib/certificates/course-certificate'
import { loadDefaultCertificates, saveDefaultCertificates } from '@/lib/certificates/course-certificate-api'
import { CertificatePreview } from './course-management/CourseCertificateDialog'

const SAME_AS_EVERYONE = 'same'
const GROUPS = [{ value: EVERYONE, label: 'Everyone' }, ...LEARNER_GROUPS]
const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }

/** The certificate each learner type gets from every course that has no certificate of its own. */
export default function CertificateDefaultsPage() {
    const { toast } = useToast()
    const [data, setData] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [rules, setRules] = useState({})
    const [previewGroup, setPreviewGroup] = useState(EVERYONE)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        const controller = new AbortController()
        setData(null)
        setLoadError('')
        loadDefaultCertificates(controller.signal)
            .then((loaded) => {
                if (controller.signal.aborted) return
                setData(loaded)
                setRules(loaded.defaultRules)
            })
            .catch((error) => { if (!controller.signal.aborted) setLoadError(error.message) })
        return () => controller.abort()
    }, [loadAttempt])

    if (loadError) {
        return (
            <div className="flex flex-col items-center gap-3 py-16">
                <p role="alert" className="text-center text-sm text-red-600">{loadError}</p>
                <Button variant="outline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry</Button>
            </div>
        )
    }
    if (!data) return <PageLoader message="Loading default certificates..." />

    const templateById = new Map(data.templates.map((template) => [template.id, template]))
    const changes = GROUPS.filter(({ value }) => (rules[value] ?? null) !== (data.defaultRules[value] ?? null))
        .map(({ value }) => ({ group: value, templateId: rules[value] ?? null }))
    const everyoneName = templateById.get(rules[EVERYONE])?.name ?? 'No certificate'

    const choose = (group, value) => {
        setRules((current) => ({ ...current, [group]: value === SAME_AS_EVERYONE ? null : value }))
        setPreviewGroup(group)
    }

    const save = async () => {
        setSaving(true)
        try {
            await saveDefaultCertificates(changes)
            setData((current) => ({ ...current, defaultRules: rules }))
            toast({ title: 'Success!', description: 'Default certificates updated.' })
        } catch (error) {
            toast({ title: 'Error', description: error.message, variant: 'destructive' })
        } finally {
            setSaving(false)
        }
    }

    const renderRow = ({ value: group, label }) => (
        <div key={group} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
            <span className="text-sm font-medium sm:w-32 sm:shrink-0">{label}</span>
            <div className="flex min-w-0 flex-1 items-center gap-2">
                <Select
                    value={rules[group] ?? (group === EVERYONE ? '' : SAME_AS_EVERYONE)}
                    onValueChange={(value) => choose(group, value)}
                    disabled={saving}
                >
                    <SelectTrigger aria-label={`Default certificate for ${label}`} className="min-w-0 flex-1">
                        <SelectValue placeholder="Choose a certificate" />
                    </SelectTrigger>
                    <SelectContent>
                        {group !== EVERYONE && (
                            <SelectItem value={SAME_AS_EVERYONE}>Same as Everyone: {everyoneName}</SelectItem>
                        )}
                        {data.templates
                            .filter((template) => template.status === 'published' || template.id === rules[group])
                            .map((template) => (
                                <SelectItem key={template.id} value={template.id}>
                                    {template.name}{template.status === 'published' ? '' : ' (retired)'}
                                </SelectItem>
                            ))}
                    </SelectContent>
                </Select>
                <Button
                    type="button"
                    variant={previewGroup === group ? 'secondary' : 'ghost'}
                    size="icon"
                    onClick={() => setPreviewGroup(group)}
                    aria-label={`Preview default certificate for ${label}`}
                    aria-pressed={previewGroup === group}
                >
                    <Eye className="h-4 w-4" />
                </Button>
            </div>
        </div>
    )

    const previewTemplate = templateById.get(rules[previewGroup] ?? rules[EVERYONE])

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-blue-100 p-2 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                        <Award className="h-6 w-6" />
                    </div>
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Default Certificates</h2>
                        <p className="text-sm text-muted-foreground">
                            Used by every course that has no certificate of its own for that learner type.
                        </p>
                    </div>
                </div>
                <Button variant="outline" asChild>
                    <Link href="/course-management">
                        <ArrowLeft className="h-4 w-4 mr-2" />
                        Course Management
                    </Link>
                </Button>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="min-w-0 space-y-4">
                    {renderRow(GROUPS[0])}
                    <p className="border-t pt-4 text-sm text-muted-foreground">
                        Different default for a learner type (optional)
                    </p>
                    {GROUPS.slice(1).map(renderRow)}
                    <div className="flex justify-end border-t pt-4">
                        <Button onClick={save} disabled={saving || changes.length === 0}>
                            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                            {saving ? 'Saving...' : 'Save'}
                        </Button>
                    </div>
                </div>
                <div className="min-w-0 space-y-2">
                    <p className="text-sm font-medium">
                        Preview: {GROUPS.find(({ value }) => value === previewGroup).label}
                    </p>
                    {previewTemplate ? (
                        <>
                            <CertificatePreview key={previewTemplate.id} template={previewTemplate} course={SAMPLE_COURSE} />
                            <p className="text-xs text-muted-foreground">{previewTemplate.name}, shown with sample details.</p>
                        </>
                    ) : (
                        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                            No default certificate is set, so courses without their own certificate give no certificate.
                        </p>
                    )}
                </div>
            </div>
        </div>
    )
}
