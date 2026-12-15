'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Award, Eye, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/page-loader'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { EVERYONE, LEARNER_GROUPS } from '@/lib/certificates/course-certificate'
import { loadDefaultCertificates, saveDefaultCertificates } from '@/lib/certificates/course-certificate-api'
import { CertificatePreview } from './course-management/CourseCertificateDialog'

const NO_DEFAULT = 'none'
// The backup default (no learner type) is used for learners whose type is missing or has no default of its own.
const BACKUP = { value: EVERYONE, label: 'Anyone else' }
const GROUPS = [...LEARNER_GROUPS, BACKUP]
const SAMPLE_COURSE = { name: 'Sample Course', type: 'course' }

/** The certificate each learner type gets from every course that has no certificate of its own. */
export default function CertificateDefaultsPage() {
    const { toast } = useToast()
    const [data, setData] = useState(null)
    const [loadError, setLoadError] = useState('')
    const [loadAttempt, setLoadAttempt] = useState(0)
    const [rules, setRules] = useState({})
    const [previewGroup, setPreviewGroup] = useState(LEARNER_GROUPS[0].value)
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
    const backupTemplate = templateById.get(rules[EVERYONE])

    const choose = (group, value) => {
        setRules((current) => ({ ...current, [group]: value === NO_DEFAULT ? null : value }))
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
                    value={rules[group] ?? NO_DEFAULT}
                    onValueChange={(value) => choose(group, value)}
                    disabled={saving}
                >
                    <SelectTrigger aria-label={`Default certificate for ${label}`} className="min-w-0 flex-1">
                        <SelectValue placeholder="Choose a certificate" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NO_DEFAULT}>
                            {group === EVERYONE
                                ? 'No backup certificate'
                                : backupTemplate ? `Use backup: ${backupTemplate.name}` : 'No default certificate'}
                        </SelectItem>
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

    // A learner type without a default gets the backup, so its preview shows the backup.
    const previewTemplate = templateById.get(rules[previewGroup]) ?? backupTemplate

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
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" asChild>
                        <Link href="/course-management">
                            <ArrowLeft className="h-4 w-4 mr-2" />
                            Course Management
                        </Link>
                    </Button>
                    <Button asChild>
                        <Link href="/course-management/certificates/designs">
                            <Upload className="h-4 w-4 mr-2" />
                            Certificate Designs
                        </Link>
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="min-w-0 space-y-4">
                    {LEARNER_GROUPS.map(renderRow)}
                    <div className="space-y-2 border-t pt-4">
                        <p className="text-sm text-muted-foreground">
                            Backup: used when a learner&apos;s type is missing or their type has no default.
                        </p>
                        {renderRow(BACKUP)}
                    </div>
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
                            <p className="text-xs text-muted-foreground">
                                {rules[previewGroup] ? '' : 'Backup: '}{previewTemplate.name}, shown with sample details.
                            </p>
                        </>
                    ) : (
                        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                            {previewGroup === EVERYONE
                                ? 'No backup certificate is set, so learners without a default get no certificate from courses without their own certificate.'
                                : 'No default certificate is set for this learner type, so courses without their own certificate give them no certificate.'}
                        </p>
                    )}
                </div>
            </div>
        </div>
    )
}
