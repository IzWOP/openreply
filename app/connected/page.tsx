type ConnectedPageProps = {
  searchParams: Promise<{ status?: string }>;
};

const MESSAGES: Record<string, string> = {
  ok: "Done. Your Instagram is connected. You can close this page.",
  already: "This Instagram is already connected. You can close this page.",
  denied: "You tapped Cancel. Open the link again and tap Allow.",
};

const FALLBACK_MESSAGE = "Something went wrong. Please tell Izzy.";

export const metadata = {
  title: "Instagram connection - OpenReply",
};

export default async function ConnectedPage({ searchParams }: ConnectedPageProps) {
  const { status } = await searchParams;
  const message = (status && MESSAGES[status]) || FALLBACK_MESSAGE;

  return (
    <main className="flex min-h-screen items-center justify-center bg-white p-6">
      <p className="max-w-md text-center text-2xl font-semibold leading-relaxed text-gray-900">
        {message}
      </p>
    </main>
  );
}
