'use client';
import Link from 'next/link';

export default function Home() {
  const slackInstallUrl = `${process.env.NEXT_PUBLIC_API_URL}/slack/install`;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center">
      <div className="bg-white rounded-2xl shadow p-10 flex flex-col items-center gap-6 w-full max-w-md">
        <h1 className="text-3xl font-bold text-gray-900">Koryo</h1>
        <p className="text-gray-500 text-center">Panel de administración de employee experience</p>

        <a
          href={slackInstallUrl}
          className="flex items-center gap-2 bg-[#4A154B] text-white px-6 py-3 rounded-lg font-medium hover:bg-[#3b1139] w-full justify-center"
>
  Añadir a Slack
        </a>

        <div className="flex flex-col gap-3 w-full">
          <Link href="/users" className="bg-blue-600 text-white text-center py-3 rounded-lg font-medium hover:bg-blue-700">
            👥 Usuarios
          </Link>
          <Link href="/surveys" className="bg-blue-600 text-white text-center py-3 rounded-lg font-medium hover:bg-blue-700">
            📋 Encuestas
          </Link>
          <Link href="/results" className="bg-blue-600 text-white text-center py-3 rounded-lg font-medium hover:bg-blue-700">
            📊 Resultados
          </Link>
        </div>
      </div>
    </div>
  );
}