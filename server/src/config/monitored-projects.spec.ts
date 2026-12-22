import { parseMonitoredProjects } from './monitored-projects';

describe('parseMonitoredProjects', () => {
  it('devuelve una lista vacía cuando no hay proyectos', () => {
    expect(parseMonitoredProjects({})).toEqual([]);
  });

  it('lee la URL, la clave y la base de cada proyecto', () => {
    const projects = parseMonitoredProjects({
      MONITORED_PROJECTS: 'tienda=Tienda Online; mi-api = Mi API',
      TIENDA_API_URL: 'https://api.example.com/api/',
      TIENDA_MONITOR_KEY: ' clave ',
      TIENDA_DB_URL: 'postgres://lector@db:5432/tienda',
    });

    expect(projects).toHaveLength(2);
    expect(projects[0]).toEqual({
      id: 'tienda',
      label: 'Tienda Online',
      apiUrl: 'https://api.example.com/api',
      monitorKey: 'clave',
      dbUrl: 'postgres://lector@db:5432/tienda',
      apiUrlEnvVar: 'TIENDA_API_URL',
      monitorKeyEnvVar: 'TIENDA_MONITOR_KEY',
    });
    expect(projects[1]).toMatchObject({
      id: 'mi-api',
      label: 'Mi API',
      apiUrl: '',
      apiUrlEnvVar: 'MI_API_API_URL',
    });
  });

  it('usa el id como nombre si no se indica otro', () => {
    expect(parseMonitoredProjects({ MONITORED_PROJECTS: 'blog' })[0].label).toBe('blog');
  });

  it('ignora ids inválidos y el id reservado del borde', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseMonitoredProjects({ MONITORED_PROJECTS: 'edge=Borde;../x=Malo;ok=Bien' }).map((p) => p.id)).toEqual(['ok']);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
