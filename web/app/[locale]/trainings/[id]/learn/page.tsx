import CoursePlayer from "@/components/CoursePlayer";

export default async function CourseLearnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="min-h-screen bg-slate-50/70">
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <CoursePlayer programId={id} />
      </main>
    </div>
  );
}
