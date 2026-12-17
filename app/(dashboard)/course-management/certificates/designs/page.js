import CertificateDesignsPage from '@/components/pages/CertificateDesignsPage'

export const runtime = 'nodejs'

export const metadata = {
    title: 'Certificate Designs - Rareminds Admin',
    description: 'Upload, preview and publish certificate designs',
}

export default function CertificateDesignsRoute() {
    // SSO authentication is handled by middleware (every /course-management page is protected).
    return <CertificateDesignsPage />
}
