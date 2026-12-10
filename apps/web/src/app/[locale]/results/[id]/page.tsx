import { ResultsScreen } from '@/components/results/ResultsScreen';

export default async function Results({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ResultsScreen id={id} />;
}
