import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { formatDate } from '../utils/format';

const PERIODS = [
  { value: '30d', label: '30 jours' },
  { value: '3m', label: '3 mois' },
  { value: '12m', label: '12 mois' },
];

const PER_UNIT = { day: 'par jour', week: 'par semaine', month: 'par mois' };

// Couleurs distinguables par les daltoniens, avec leur variante mode sombre.
const COLOR_VARS = '[--serie-1:#257de0] dark:[--serie-1:#338ced] [--serie-2:#f47230] dark:[--serie-2:#e76624] [--serie-3:#00b894] dark:[--serie-3:#00a888]';

const CHARTS = [
  {
    title: 'Artisans inscrits',
    hint: () => 'Total cumulé',
    series: [{ key: 'total', label: 'Inscrits', color: 'var(--serie-1)' }],
  },
  {
    title: 'Nouvelles inscriptions',
    hint: (unit) => PER_UNIT[unit],
    series: [{ key: 'signups', label: 'Nouveaux', color: 'var(--serie-1)' }],
  },
  {
    title: 'Artisans actifs',
    hint: (unit) => PER_UNIT[unit],
    series: [
      { key: 'openers', label: "Ont ouvert l'appli", color: 'var(--serie-1)' },
      { key: 'creators', label: 'Ont créé un devis, une facture ou un client', color: 'var(--serie-2)' },
    ],
  },
  {
    title: 'Créations',
    hint: (unit) => PER_UNIT[unit],
    series: [
      { key: 'quotes', label: 'Devis', color: 'var(--serie-1)' },
      { key: 'invoices', label: 'Factures', color: 'var(--serie-2)' },
      { key: 'clients', label: 'Clients', color: 'var(--serie-3)' },
    ],
  },
];

const TABLE_COLUMNS = CHARTS.flatMap((c) => c.series);

/* Midi : la date reste la même quel que soit le fuseau du navigateur. */
const labels = (start, unit) => {
  const date = `${start}T12:00:00`;
  if (unit === 'month') {
    return {
      short: formatDate(date, { month: 'short' }),
      long: formatDate(date, { month: 'long', year: 'numeric' }),
    };
  }
  const day = formatDate(date, { day: 'numeric', month: 'short' });
  return { short: day, long: unit === 'week' ? `Semaine du ${day}` : day };
};

const LineKey = ({ color }) => (
  <span aria-hidden="true" className="inline-block w-3 h-0.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
);

const ChartTooltip = ({ active, payload, series }) => {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-sm px-3 py-2 text-xs text-gray-500 dark:text-gray-400 space-y-1 max-w-[220px]">
      <p>{point.long}{point.current && ' (en cours)'}</p>
      {series.map((s) => (
        <p key={s.key} className="flex items-center gap-2">
          <LineKey color={s.color} />
          <span className="font-semibold text-gray-900 dark:text-white">{point[s.key] ?? 'non mesuré'}</span>
          <span>{s.label}</span>
        </p>
      ))}
    </div>
  );
};

const ChartCard = ({ title, hint, series, points }) => (
  <section className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 p-4 min-w-0 flex flex-col">
    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
      {title} <span className="font-normal text-xs text-gray-500 dark:text-gray-400">{hint}</span>
    </h3>
    {series.length > 1 && (
      <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 text-xs text-gray-600 dark:text-gray-300">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5"><LineKey color={s.color} />{s.label}</li>
        ))}
      </ul>
    )}
    <div className="h-48 mt-auto pt-3">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#9CA3AF" strokeOpacity={0.2} vertical={false} />
          <XAxis dataKey="short" axisLine={false} tickLine={false} tick={{ fill: '#9CA3AF', fontSize: 11 }} minTickGap={16} />
          <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#9CA3AF', fontSize: 11 }} width={32} />
          <Tooltip content={<ChartTooltip series={series} />} cursor={{ stroke: '#9CA3AF', strokeWidth: 1 }} />
          {series.map((s) => (
            <Line
              key={s.key}
              type="linear"
              dataKey={s.key}
              name={s.label}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  </section>
);

/** Courbes d'évolution de la plateforme (page admin). */
const AdminStatsCharts = () => {
  const [period, setPeriod] = useState('3m');
  const { data, isLoading, isError, isPlaceholderData } = useQuery({
    queryKey: ['admin-stats', 'series', period],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_admin_stats_series', { p_period: period });
      if (error) throw error;
      return data;
    },
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
  });

  const unit = data?.unit;
  const points = (data?.points || []).map((p, i, all) => ({
    ...p,
    ...labels(p.start, unit),
    current: i === all.length - 1,
  }));

  return (
    <div className={`space-y-3 ${COLOR_VARS}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Évolution</h2>
        <div role="group" aria-label="Période des courbes" className="flex gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-lg">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={period === p.value}
              onClick={() => setPeriod(p.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                period === p.value
                  ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="w-5 h-5 text-blue-600 animate-spin" /></div>
      ) : isError ? (
        <p className="text-sm text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 p-4">
          Les courbes n'ont pas pu être chargées. Les autres chiffres de la page restent à jour.
        </p>
      ) : (
        <div className={`space-y-3 transition-opacity ${isPlaceholderData ? 'opacity-50' : ''}`}>
          <div className="grid md:grid-cols-2 gap-3">
            {CHARTS.map((c) => (
              <ChartCard key={c.title} title={c.title} hint={c.hint(unit)} series={c.series} points={points} />
            ))}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 px-1">
            Le dernier point est la période en cours, donc incomplète.
            {data?.tracking_start && ` Les ouvertures de l'appli sont mesurées depuis le ${formatDate(data.tracking_start)}.`}
          </p>
          <details className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800">
            <summary className="px-4 py-3 text-xs font-medium text-gray-600 dark:text-gray-300 cursor-pointer">Voir les chiffres des courbes</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-gray-500 dark:text-gray-400 border-y border-gray-100 dark:border-gray-800">
                    <th className="px-4 py-2 font-medium text-left">Période</th>
                    {TABLE_COLUMNS.map((c) => <th key={c.key} className="px-3 py-2 font-medium text-right">{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[...points].reverse().map((p) => (
                    <tr key={p.start} className="border-b border-gray-50 dark:border-gray-800/50 last:border-0 text-gray-700 dark:text-gray-300">
                      <td className="px-4 py-2 whitespace-nowrap">{p.long}</td>
                      {TABLE_COLUMNS.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{p[c.key] ?? '—'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </div>
  );
};

export default AdminStatsCharts;
