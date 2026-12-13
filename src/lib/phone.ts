import { isPossiblePhoneNumber, parsePhoneNumberFromString } from 'libphonenumber-js'

export const isPhoneOrEmpty = (value: string) => value === '' || isPossiblePhoneNumber(value)

export const formatPhone = (value: string) =>
  value === '' ? value : (parsePhoneNumberFromString(value)?.formatInternational() ?? value)
