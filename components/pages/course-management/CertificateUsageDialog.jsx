'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EVERYONE, LEARNER_GROUPS } from '@/lib/certificates/course-certificate'
import { loadCertificateTemplateUsage } from '@/lib/certificates/course-certificate-api'

const GROUP_LABELS = Object.fromEntries([[EVERYONE, 'Everyone'], ...LEARNER_GROUPS.map(({ value, label }) => [value, label])])

/**
 * The courses and defaults that use a design. Shown from "Used by", and when a design cannot be deleted
 * because it is still used (blocked).
 */
export function CertificateUsageDialog({ template, blocked = false, onClose }) {
    const [usage, setUsage] = useState(null)
    const [error, setError] = useState('')
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        const controller = new AbortController()
        setUsage(null)
        setError('')
        loadCertificateTemplateUsage(template.id, controller.signal)
            .then((loaded) => { if (!controller.signal.aborted) setUsage(loaded.usage) })
            .catch((loadError) => { if (!controller.signal.aborted) setError(loadError.message) })
        return () => controller.abort()
    }, [template.id, attempt])

    let content
    if (error) {
        content = (
            <div className="flex flex-col items-center gap-3 py-6">
                <p role="alert" className="text-center text-sm text-red-600">{error}</p>
                <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>Retry</Button>
            </div>
        )
    } else if (!usage) {
        content = (
            <p role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading...
            </p>
        )
    } else if (!usage.length) {
        content = <p className="py-6 text-center text-sm text-muted-foreground">No course or default uses this design.</p>
    } else {
        content = (
            <ul className="max-h-80 divide-y overflow-y-auto rounded-md border text-sm">
                {usage.map((setting) => (
                    <li key={`${setting.courseId}-${setting.group}`} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:justify-between sm:gap-3">
                        <span className="min-w-0 break-words font-medium">{setting.courseId ? setting.courseName : 'Default certificate'}</span>
                        <span className="shrink-0 text-muted-foreground">{GROUP_LABELS[setting.group]}</span>
                    </li>
                ))}
            </ul>
        )
    }

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{blocked ? `"${template.name}" is still used` : `Where "${template.name}" is used`}</DialogTitle>
                    <DialogDescription>
                        {blocked
                            ? 'Choose another design for these courses and defaults first, then delete it.'
                            : 'The courses and default certificates that give this design.'}
                    </DialogDescription>
                </DialogHeader>
                {content}
                <p className="text-xs text-muted-foreground">
                    Change a course in{' '}
                    <Link href="/course-management" className="font-medium text-primary underline">Course Management</Link>{' '}
                    (its Certificate option), and defaults on the{' '}
                    <Link href="/course-management/certificates" className="font-medium text-primary underline">Default Certificates</Link>{' '}
                    page.
                </p>
            </DialogContent>
        </Dialog>
    )
}
