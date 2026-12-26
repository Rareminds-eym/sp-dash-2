import CertificateDefaultsPage from '@/components/pages/CertificateDefaultsPage'

export const runtime = 'nodejs'

export const metadata = {
    title: 'Default Certificates - Rareminds Admin',
    description: 'Choose the certificate each learner type gets by default',
}

export default function CertificateDefaultsRoute() {
    // SSO authentication is handled by middleware (every /course-management page is protected).
    return <CertificateDefaultsPage />
}
