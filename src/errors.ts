import { GraphQLError } from 'graphql';

const error = (message: string, code: string) => new GraphQLError(message, { extensions: { code } });

export const unauthenticated = () => error('You must be logged in', 'UNAUTHENTICATED');
export const forbidden = (message = 'You are not allowed to do that') => error(message, 'FORBIDDEN');
export const notFound = (what: string) => error(`${what} not found`, 'NOT_FOUND');
export const badInput = (message: string) => error(message, 'BAD_USER_INPUT');
